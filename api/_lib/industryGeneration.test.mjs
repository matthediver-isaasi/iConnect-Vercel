import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createIndustryContentHandler } from '../_routes/platform/industry-content.js';
import { CONTENT_TYPES, preflight, withOrganisationLogo } from '../../shared/industryContent.js';
import { generationOrder, missingImages, quantityProblem } from '../../shared/industryGeneration.js';
import { contentProblem } from './industryPrompts.js';
import { createMemoryLibrary } from './industryLibrary.memory.mjs';
import { createFakeAi } from './industryGeneration.fixture.fake.mjs';

function call(handler, { method = 'GET', query = {}, body } = {}) {
  return new Promise((resolve) => {
    const res = { code: 200, setHeader() {}, status(code) { this.code = code; return this; }, json(data) { resolve({ status: this.code, body: data }); } };
    handler({ method, query, body, headers: {} }, res);
  });
}

async function setup(options) {
  const db = createMemoryLibrary();
  const ai = createFakeAi(options);
  const handler = createIndustryContentHandler({ db, getOwner: async () => ({ email: 'owner@example.test' }), getAi: () => ai });
  const post = (body) => call(handler, { method: 'POST', body });
  const industryId = (await post({ action: 'create_industry', name: 'Engineering' })).body.id;
  const profile = (await post({ action: 'draft_story_profile', industryId })).body.profile;
  const items = () => db.rows('industry_content_item');
  const drive = async (job) => {
    let result = { job };
    for (let n = 0; n < 200 && result.job.status === 'running' && !result.pause; n += 1) {
      result = (await post({ action: 'run_generation', jobId: job.id })).body;
    }
    return result;
  };
  const save = () => post({ action: 'save_story_profile', industryId, profile, revision: db.rows('industry')[0].revision });
  const start = (body) => post({ action: 'start_generation', industryId, ...body });
  return { db, ai, handler, post, industryId, items, drive, save, start };
}

test('a whole library is generated in batches, linked, inactive and told one story', async () => {
  const { db, ai, industryId, items, drive, save, start, handler } = await setup();
  const quantities = Object.fromEntries(CONTENT_TYPES.map((t) => [t.key, t.key === 'news' ? 4 : 1]));
  assert.equal((await start({ quantities })).body.code, 'PROFILE_REQUIRED');
  assert.equal((await save()).status, 200);
  const started = (await start({ quantities, images: true, guidance: { tone: 'Plain spoken' } })).body.job;
  assert.equal((await start({ quantities })).body.code, 'RUN_IN_PROGRESS');
  const done = (await drive(started)).job;
  assert.equal(done.status, 'completed', JSON.stringify(done.errors));
  assert.equal(done.created, CONTENT_TYPES.length + 3);
  assert.equal(items().length, done.created);
  assert.ok(items().every((i) => i.status === 'inactive' && i.creation_method === 'ai'));
  assert.ok(items().filter((i) => i.type === 'news').every((i) => i.content.image && !i.content.body.includes('script')));
  const resource = items().find((i) => i.type === 'resource');
  assert.ok(resource.content.document);
  const member = items().find((i) => i.type === 'member');
  assert.ok(member.content.photo && member.content.membershipType);
  const assetIds = db.rows('industry_content_asset').map((a) => a.id);
  assert.deepEqual(preflight(items(), { assetIds }).filter((i) => i.status === 'active'), []);
  assert.ok(!items().some((i) => JSON.stringify(i.content).includes('invented-key')));
  const written = ai.prompts.slice(1);
  assert.ok(written.every((p) => p.user.includes('Quillbrook Institute') && p.user.includes('Plain spoken') && p.system.includes('British English')));
  const usage = db.rows('ai_usage_event');
  assert.ok(usage.every((u) => u.tenant_id === null && u.status === 'succeeded'));
  assert.ok(usage.some((u) => u.operation === 'image_generation'));
  assert.equal((await call(handler, { query: { industry: industryId, view: 'jobs' } })).body.jobs[0].id, started.id);
});

test('successes are kept, and retry writes only what is missing', async () => {
  let broken = true;
  const { items, drive, save, start, post } = await setup({
    entry: (value, type, serial) => (broken && serial === 2 ? { ...value, content: { ...value.content, summary: 'Endorsed by the Acme Society' } } : value),
  });
  await save();
  const first = (await drive((await start({ quantities: { news: 4 }, images: true })).body.job)).job;
  assert.equal(first.status, 'completed_with_errors');
  assert.equal(items().length, 3);
  assert.match(first.errors[0].message, /endorsement/);
  broken = false;
  const retried = (await post({ action: 'retry_generation', jobId: first.id })).body.job;
  const second = (await drive(retried)).job;
  assert.equal(second.status, 'completed', JSON.stringify(second.errors));
  assert.equal(items().length, 4);
  assert.ok(items().every((i) => i.content.image));
});

test('an unavailable provider pauses the run without losing the step', async () => {
  let down = false;
  const { db, drive, save, start, post } = await setup({ down: () => down });
  await save();
  const job = (await start({ quantities: { membership_benefit: 2 } })).body.job;
  down = true;
  const paused = await drive(job);
  assert.equal(paused.pause, true);
  assert.match(paused.message, /rate limit was reached.*Nothing was lost/);
  assert.equal(paused.job.status, 'running');
  assert.equal(db.rows('industry_generation_job')[0].steps[0].attempts, 0);
  down = false;
  assert.equal((await drive(job)).job.status, 'completed');
  const other = (await start({ quantities: { membership_benefit: 1 } })).body.job;
  assert.equal((await post({ action: 'cancel_generation', jobId: other.id })).body.job.status, 'cancelled');
});

test('approved items are overwritten only with confirmation, and never over a later edit', async () => {
  const { items, drive, save, start, post, industryId } = await setup();
  await save();
  await drive((await start({ quantities: { news: 1 }, images: true })).body.job);
  const [news] = items();
  await post({ action: 'set_status', industryId, ids: [news.id], status: 'active' });
  const before = structuredClone(items()[0]);
  assert.equal((await start({ itemId: news.id, parts: { text: true } })).body.code, 'CONFIRM_OVERWRITE');

  const edited = (await start({ itemId: news.id, parts: { text: true, image: true }, confirmOverwrite: true })).body.job;
  items()[0].revision += 1;
  const refused = (await drive(edited)).job;
  assert.equal(refused.status, 'completed_with_errors');
  assert.match(refused.errors[0].message, /changed after the run started/);
  assert.deepEqual(items()[0].content, before.content);

  const done = (await drive((await start({ itemId: news.id, parts: { text: true, image: true }, confirmOverwrite: true })).body.job)).job;
  assert.equal(done.status, 'completed', JSON.stringify(done.errors));
  const [after] = items();
  assert.equal(after.status, 'inactive');
  assert.equal(after.library_key, before.library_key);
  assert.notEqual(after.title, before.title);
  assert.notEqual(after.content.image, before.content.image);
});

test('missing pictures are added without touching wording, approval or existing pictures', async () => {
  const { post, industryId, items, drive, save, start } = await setup();
  await save();
  await drive((await start({ quantities: { news: 2 }, images: false })).body.job);
  await drive((await start({ quantities: { news: 1 }, images: true })).body.job);
  await post({ action: 'set_status', industryId, ids: items().map((i) => i.id), status: 'active' });
  const before = structuredClone(items());

  const done = (await drive((await start({ fillImages: true })).body.job)).job;
  assert.equal(done.status, 'completed', JSON.stringify(done.errors));
  assert.equal(done.total, 2);
  for (const [index, item] of items().entries()) {
    const { image, ...words } = item.content;
    const { image: had, ...old } = before[index].content;
    assert.ok(image);
    if (had) assert.equal(image, had);
    assert.deepEqual(words, old);
    assert.equal(item.title, before[index].title);
    assert.equal(item.status, 'active');
  }
  assert.equal((await start({ fillImages: true })).body.error, 'No pictures are missing.');
});

test('links and web addresses are never taken from the model; a document can be renewed', async () => {
  const { items, drive, save, start } = await setup({ entry: (v) => (v.content.url ? { ...v, content: { ...v.content, resourceType: 'external_link' } } : v) });
  await save();
  await drive((await start({ quantities: { resource: 1 } })).body.job);
  assert.match(items()[0].content.url, /^https:\/\/example\.org\//);
  items()[0].content = { description: 'Mine', resourceType: 'document', document: '00000000-0000-4000-8000-000000000001' };
  const done = (await drive((await start({ itemId: items()[0].id, parts: { document: true } })).body.job)).job;
  assert.equal(done.status, 'completed', JSON.stringify(done.errors));
  assert.equal(items()[0].content.description, 'Mine');
  assert.notEqual(items()[0].content.document, '00000000-0000-4000-8000-000000000001');
});

test('quantities, ordering and wording checks', () => {
  assert.match(quantityProblem({ member: 2 }, []), /membership type first/);
  assert.equal(quantityProblem({ member: 2 }, [{ type: 'membership_type' }]), null);
  assert.match(quantityProblem({ news: 51 }, []), /0 to 50/);
  const order = generationOrder();
  assert.ok(order.indexOf('membership_type') < order.indexOf('member'));
  assert.ok(contentProblem('Accredited by the National Council'));
  assert.ok(contentProblem('See https://www.bbc.co.uk'));
  assert.equal(contentProblem('Courses accredited by Quillbrook Institute, approved by our board. me@example.org', 'Quillbrook Institute'), null);
});

test('generation is reachable only from platform admin, never tenant signup', () => {
  const root = new URL('../', import.meta.url);
  const importers = readdirSync(root, { recursive: true })
    .filter((f) => /\.js$/.test(f) && !/\.test\./.test(f))
    .filter((f) => /from '[^']*industry(Generation|Ai|Prompts)\.js'/.test(readFileSync(new URL(f, root), 'utf8')))
    .filter((f) => !f.startsWith('_lib/industry'));
  assert.deepEqual(importers, ['_routes/platform/industry-content.js']);
});

test('a section is regenerated in place: new people, same keys and links, only when confirmed', async () => {
  let broken = false;
  const { post, industryId, items, drive, save, start } = await setup({
    entry: (value, type, serial) => (broken && type.key === 'member' && serial % 2 ? { ...value, content: { ...value.content, biography: 'Endorsed by the Acme Society' } } : value),
  });
  await save();
  await drive((await start({ quantities: { membership_type: 1, member: 2 }, images: true })).body.job);
  await post({ action: 'set_status', industryId, ids: items().map((i) => i.id), status: 'active' });
  const members = () => items().filter((i) => i.type === 'member');
  const before = structuredClone(members());
  const type = structuredClone(items().find((i) => i.type === 'membership_type'));
  assert.equal((await start({ regenerateType: 'member' })).body.code, 'CONFIRM_OVERWRITE');

  broken = true;
  const partly = (await drive((await start({ regenerateType: 'member', confirmOverwrite: true })).body.job)).job;
  assert.equal(partly.status, 'completed_with_errors', JSON.stringify(partly));
  assert.equal(partly.replaced, 1);
  const kept = members().find((m) => m.status === 'active');
  assert.deepEqual(kept, before.find((m) => m.id === kept.id), 'a failed replacement leaves the item and its photo alone');

  broken = false;
  const done = (await drive((await post({ action: 'retry_generation', jobId: partly.id })).body.job)).job;
  assert.equal(done.status, 'completed', JSON.stringify(done.errors));
  for (const [index, member] of members().entries()) {
    assert.equal(member.library_key, before[index].library_key);
    assert.equal(member.status, 'inactive');
    assert.notEqual(member.title, before[index].title);
    assert.ok(member.content.photo && member.content.photo !== before[index].content.photo);
    assert.ok(member.content.appearanceEthnicity && member.content.appearanceGender);
    assert.deepEqual(member.content.membershipType, before[index].content.membershipType);
  }
  assert.deepEqual(items().find((i) => i.type === 'membership_type'), type);
});

test('a person who repeats a surname is refused', async () => {
  const { items, drive, save, start } = await setup({
    entry: (value, type) => (type.key === 'member' ? { ...value, content: { ...value.content, lastName: 'Fernwick' } } : value),
  });
  await save();
  const done = (await drive((await start({ quantities: { membership_type: 1, member: 2 }, images: false })).body.job)).job;
  assert.equal(items().filter((i) => i.type === 'member').length, 1);
  assert.match(done.errors[0].message, /repeats a surname/);
});

test('logos differ from one another, and can be redrawn without rewriting', async () => {
  const { ai, post, industryId, items, drive, save, start } = await setup();
  const drawn = [];
  const image = ai.image.bind(ai);
  ai.image = (request) => { drawn.push(request.prompt); return image(request); };
  await save();
  await drive((await start({ quantities: { organisation: 4 }, images: true })).body.job);
  const look = (prompt) => prompt.split('Design it as ')[1].split('. Flat')[0];
  assert.equal(new Set(drawn.map(look)).size, 4);
  await post({ action: 'set_status', industryId, ids: items().map((i) => i.id), status: 'active' });
  const before = structuredClone(items());
  const done = (await drive((await start({ regenerateType: 'organisation', imagesOnly: true, confirmOverwrite: true })).body.job)).job;
  assert.equal(done.status, 'completed', JSON.stringify(done.errors));
  assert.equal(done.total, 4);
  for (const [index, item] of items().entries()) {
    const { logo, ...words } = item.content;
    const { logo: had, ...old } = before[index].content;
    assert.ok(logo !== had);
    assert.deepEqual(words, old);
    assert.equal(item.title, before[index].title);
  }
});

test('a sponsor that is one of the organisations uses its logo and has none drawn', async () => {
  const { items, drive, save, start, post, industryId } = await setup();
  await save();
  const done = (await drive((await start({ quantities: { organisation: 1, sponsor: 1 }, images: true })).body.job)).job;
  assert.equal(done.status, 'completed', JSON.stringify(done.errors));
  const organisation = items().find((i) => i.type === 'organisation');
  const sponsor = items().find((i) => i.type === 'sponsor');
  assert.equal(sponsor.content.organisation, organisation.library_key);
  assert.equal(sponsor.content.logo, undefined);
  assert.equal(withOrganisationLogo(sponsor, items()).content.logo, organisation.content.logo);
  assert.deepEqual(missingImages(items()), []);
  await post({ action: 'set_status', industryId, ids: items().map((i) => i.id), status: 'active' });
  assert.match((await start({ regenerateType: 'sponsor', imagesOnly: true, confirmOverwrite: true })).body.error, /Organisations section/);
});
