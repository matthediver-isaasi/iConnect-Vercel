/**
 * Batched AI generation into the Industry Content Library. A run is a list of
 * small steps; each request does one, so a large run survives timeouts, can be
 * resumed or retried, and keeps whatever succeeded. Started only from platform
 * admin (never by tenant signup).
 */
import { createHash, randomUUID } from 'node:crypto';
import { contentType, isPersonType, itemRefs, sponsorOrganisation } from '../../shared/industryContent.js';
import {
  GUIDANCE_FIELDS, PROFILE_FIELDS, assetFields, batchSize, documentFields, generationOrder, missingImages, profileProblem, quantityProblem, readText,
} from '../../shared/industryGeneration.js';
import { recordAiUsageEvent } from './aiUsage.js';
import { IMAGE_MODEL, TEXT_MODEL } from './industryAi.js';
import {
  contentProblem, documentSections, imagePrompt, itemPrompt, parseJson, profilePrompt, readGenerated,
} from './industryPrompts.js';
import { allocatePeople, describePeople } from './industryPeople.js';
import {
  BUCKET, LibraryError, allItems, check, cleanHtml, findIndustry, refuse, uuid,
} from './industryLibrary.js';

/** Longer than the router's time limit, so a live step is never run twice. */
const LEASE_MS = 330000;
const MAX_ATTEMPTS = 3;
const now = () => new Date().toISOString();
const needAi = (ai) => ai || refuse('AI is not configured on this server.', 503, 'AI_NOT_CONFIGURED');

/** The provider is unavailable: stop the run rather than fail every step. */
class ProviderDown extends Error {}

/** What stopped the run, for the platform owner. Sign-in errors can quote part of the key, so theirs is never shown. */
function downReason(error) {
  if (error.status === 401 || error.status === 403) return `The AI service rejected the server's sign-in (${error.status}).`;
  const said = String(error.message || 'no reason given').replace(/\b(sk|key)-[\w*.-]+/gi, '[key]').slice(0, 200);
  if (error.code === 'insufficient_quota' || /quota|billing/i.test(said)) return `The AI account has no credit left: ${said}`;
  if (error.status === 429) return `The AI service's rate limit was reached. Wait a few minutes. It said: ${said}`;
  return `The AI service is unavailable: ${said}`;
}

async function callProvider(db, ai, kind, request) {
  const image = kind === 'image';
  const usage = (status) => recordAiUsageEvent(db, {
    tenantId: null, operation: image ? 'image_generation' : 'generation', model: image ? IMAGE_MODEL : TEXT_MODEL,
    units: image ? { images: 1 } : { textCalls: 1 }, status,
  });
  try {
    const result = await ai[kind](request);
    await usage('succeeded');
    return result;
  } catch (error) {
    await usage('failed');
    console.error('[industry generation] provider', error.status || '', error.message);
    // A refused request is about this step only.
    // The reason is shown to the platform owner: without it a retired model looks like bad content.
    if (error.status === 400) throw new LibraryError(`The AI service refused this request: ${String(error.message || 'no reason given').slice(0, 200)}`);
    throw new ProviderDown(`${downReason(error).replace(/\.$/, '')}. Nothing was lost: continue the run later.`);
  }
}

async function saveStoryProfile(db, body, by) {
  const industry = await findIndustry(db, body.industryId);
  const profile = readText(PROFILE_FIELDS, body.profile);
  const problem = profileProblem(profile);
  if (problem) refuse(problem);
  if (!Number.isInteger(body.revision)) refuse('Reload and try again.');
  const saved = check(await db.from('industry').update({
    story_profile: profile, revision: body.revision + 1, updated_by_email: by, updated_at: now(),
  }).eq('id', industry.id).eq('revision', body.revision).select('id'));
  if (!saved?.length) refuse('Someone else changed this. Reload and try again.', 409);
  return { revision: body.revision + 1 };
}

/** A suggestion only: nothing is stored until the owner saves it. */
async function draftStoryProfile(db, body, by, ai) {
  const industry = await findIndustry(db, body.industryId);
  needAi(ai);
  let raw;
  try {
    raw = await callProvider(db, ai, 'json', profilePrompt({ industry, guidance: readText(GUIDANCE_FIELDS, body.guidance) }));
  } catch (error) {
    if (error instanceof ProviderDown) refuse(error.message, 502);
    throw error;
  }
  const profile = readText(PROFILE_FIELDS, parseJson(raw));
  if (profileProblem(profile) || contentProblem(profile, profile.organisationName)) {
    refuse('The draft was not usable. Please try again.', 502);
  }
  return { profile };
}

const slotKey = (jobId, stepId, index, type) => `${type}-${createHash('sha256').update(`${jobId}:${stepId}:${index}`).digest('hex').slice(0, 12)}`;

/** Every picture on these items, new or replacing the old one. Wording is not touched. */
const planPictures = (items) => [...items]
  .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
  .flatMap((item) => assetFields(item.type, 'image').map((field) => ({
    kind: 'image', type: item.type, key: item.library_key, title: item.title, field: field.key,
    replace: true, revision: item.revision, status: 'pending', attempts: 0,
  })))
  .map((step, i) => ({ ...step, id: `i${i + 1}` }));

/** Text first in dependency order, then pictures. */
function planLibrary(jobId, quantities, withImages) {
  const text = [];
  const pictures = [];
  for (const type of generationOrder()) {
    const total = quantities[type] || 0;
    for (let done = 0; done < total; done += batchSize(type)) {
      const id = `t${text.length + 1}`;
      const count = Math.min(batchSize(type), total - done);
      const keys = Array.from({ length: count }, (_, i) => slotKey(jobId, id, i, type));
      text.push({ id, kind: 'text', type, keys, status: 'pending', attempts: 0, created: 0 });
      for (const key of keys) {
        for (const field of withImages ? assetFields(type, 'image') : []) {
          pictures.push({ id: `i${pictures.length + 1}`, kind: 'image', type, key, field: field.key, status: 'pending', attempts: 0 });
        }
      }
    }
  }
  return [...text, ...pictures];
}

function planItem(item, parts) {
  const base = { type: item.type, key: item.library_key, title: item.title, revision: item.revision, status: 'pending', attempts: 0 };
  const steps = [];
  const document = Boolean(parts.document) && documentFields(item.type, item.content).length > 0;
  if (parts.text || document) steps.push({ ...base, id: 'r1', kind: 'rewrite', text: Boolean(parts.text), document });
  if (parts.image) assetFields(item.type, 'image').forEach((f, i) => steps.push({ ...base, id: `i${i + 1}`, kind: 'image', field: f.key, replace: true }));
  return steps;
}

/**
 * Every item in one section, written afresh in place: its library key stays, so
 * content that links to it still does. People are new people, balanced against
 * everyone in the other sections, so their photos are always drawn again.
 */
function planSection(items, type, withImages) {
  const section = items.filter((item) => item.type === type)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const people = isPersonType(type) ? allocatePeople(items.filter((item) => item.type !== type), section.length) : null;
  const images = Boolean(people) || withImages;
  const base = (item) => ({ type, key: item.library_key, title: item.title, status: 'pending', attempts: 0 });
  const text = section.map((item, i) => ({
    ...base(item), id: `r${i + 1}`, kind: 'replace', keys: [item.library_key], revision: item.revision,
    images, ...(people ? { appearance: people[i] } : {}),
  }));
  const pictures = images ? section.flatMap((item, i) => assetFields(type, 'image')
    .map((field) => ({ ...base(item), after: `r${i + 1}`, kind: 'image', field: field.key })))
    .map((step, i) => ({ ...step, id: `i${i + 1}` })) : [];
  return [...text, ...pictures];
}

export function jobSummary(job) {
  const of = (status) => job.steps.filter((s) => s.status === status);
  const label = (s) => `${s.kind === 'image' ? 'Image for ' : ''}${s.title || contentType(s.type)?.plural || s.type}`;
  return {
    id: job.id, title: job.title, status: job.status, createdAt: job.created_at, createdBy: job.created_by_email,
    total: job.steps.length, finished: job.steps.filter((s) => !['pending', 'running'].includes(s.status)).length,
    failed: of('failed').length, replaced: of('done').filter((s) => s.kind === 'replace').length, created: job.steps.reduce((sum, s) => sum + (s.created || 0), 0),
    errors: of('failed').map((s) => ({ step: s.id, label: label(s), message: s.error })),
  };
}

async function findJob(db, id) {
  return check(await db.from('industry_generation_job').select('*').eq('id', uuid(id, 'run')).maybeSingle())
    || refuse('That run no longer exists.', 404);
}

export async function listJobs(db, industryId) {
  const rows = check(await db.from('industry_generation_job').select('*')
    .eq('industry_id', uuid(industryId, 'industry')).order('created_at', { ascending: false }).limit(10)) || [];
  return rows.map(jobSummary);
}

/** Compare-and-swap on the run; returns the new row, or null if it moved on. */
async function swap(db, job, patch) {
  const rows = check(await db.from('industry_generation_job')
    .update({ ...patch, revision: job.revision + 1, updated_at: now() })
    .eq('id', job.id).eq('revision', job.revision).select('*'));
  return rows?.[0] || null;
}

/** Apply a change to the latest copy of a run, retrying if it moved. */
async function change(db, id, apply) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const job = await findJob(db, id);
    const saved = await swap(db, job, apply(job));
    if (saved) return saved;
  }
  return refuse('This run is busy. Try again.', 409);
}

const settled = (steps) => (steps.some((s) => s.status === 'pending' || s.status === 'running')
  ? 'running' : steps.some((s) => s.status === 'failed') ? 'completed_with_errors' : 'completed');

const oneAtATime = () => refuse('Another run is unfinished for this industry. Continue or cancel it first.', 409, 'RUN_IN_PROGRESS');

async function startGeneration(db, body, by, ai) {
  const industry = await findIndustry(db, body.industryId);
  needAi(ai);
  if (profileProblem(industry.story_profile)) refuse('Save the story profile for this industry first.', 409, 'PROFILE_REQUIRED');
  const running = check(await db.from('industry_generation_job').select('id')
    .eq('industry_id', industry.id).eq('status', 'running')) || [];
  if (running.length) oneAtATime();

  const items = await allItems(db, industry.id);
  const id = randomUUID();
  const options = { guidance: readText(GUIDANCE_FIELDS, body.guidance) };
  let steps;
  let title;
  if (body.replacePhotos === true) {
    steps = planPictures(items.filter((i) => isPersonType(i.type)));
    if (!steps.length) refuse('There are no members or speakers yet.');
    if (items.some((i) => isPersonType(i.type) && i.status === 'active') && body.confirmOverwrite !== true) {
      refuse('Some of these people are approved. Confirm that their photos may be replaced.', 409, 'CONFIRM_OVERWRITE');
    }
    options.replacePhotos = true;
    options.confirmOverwrite = body.confirmOverwrite === true;
    title = `Replace ${steps.length} people ${steps.length === 1 ? 'photo' : 'photos'}`;
  } else if (body.fillImages === true) {
    // Only empty pictures are filled, so wording and approval stay as they are.
    steps = missingImages(items).map(({ item, field }, i) => ({
      id: `i${i + 1}`, kind: 'image', type: item.type, key: item.library_key, title: item.title, field, status: 'pending', attempts: 0,
    }));
    if (!steps.length) refuse('No pictures are missing.');
    options.fillImages = true;
    title = `Add ${steps.length} missing ${steps.length === 1 ? 'image' : 'images'}`;
  } else if (body.regenerateType !== undefined) {
    const definition = contentType(body.regenerateType) || refuse('Choose a section.');
    const section = items.filter((i) => i.type === definition.key);
    if (!section.length) refuse('There is nothing in this section to regenerate.');
    if (section.some((i) => i.status === 'active') && body.confirmOverwrite !== true) {
      refuse('Some of these items are approved. Confirm that they may be replaced.', 409, 'CONFIRM_OVERWRITE');
    }
    options.regenerateType = definition.key;
    options.confirmOverwrite = body.confirmOverwrite === true;
    if (body.imagesOnly === true) {
      const own = section.filter((i) => !sponsorOrganisation(i, items));
      steps = planPictures(own);
      if (!steps.length) {
        refuse(own.length < section.length
          ? 'These use their organisations’ logos. Redraw them in the Organisations section.' : 'This section has no pictures.');
      }
      title = `New pictures for all ${definition.plural.toLowerCase()}`;
    } else {
      steps = planSection(items, definition.key, body.images === true);
      title = `Regenerate all ${definition.plural.toLowerCase()}`;
    }
  } else if (body.itemId !== undefined) {
    const item = items.find((i) => i.id === body.itemId) || refuse('That item no longer exists.', 404);
    // Active means approved.
    if (item.status === 'active' && body.confirmOverwrite !== true) {
      refuse('This item is approved. Confirm that it may be overwritten.', 409, 'CONFIRM_OVERWRITE');
    }
    options.confirmOverwrite = body.confirmOverwrite === true;
    steps = planItem(item, body.parts || {});
    if (!steps.length) refuse('Choose what to generate.');
    title = `Regenerate “${item.title}”`.slice(0, 200);
  } else {
    const quantities = body.quantities || {};
    const problem = quantityProblem(quantities, items);
    if (problem) refuse(problem);
    options.quantities = quantities;
    options.images = body.images === true;
    steps = planLibrary(id, quantities, options.images);
    const total = Object.values(quantities).reduce((sum, n) => sum + n, 0);
    title = `Generate ${total} ${total === 1 ? 'item' : 'items'}`;
  }
  const inserted = await db.from('industry_generation_job').insert({
    id, industry_id: industry.id, title, status: 'running', options, steps, created_by_email: by, updated_by_email: by,
  }).select('*').single();
  if (inserted.error?.code === '23505') oneAtATime();
  return { job: jobSummary(check(inserted)) };
}

/** Store a private file; files are never overwritten. */
async function storeAsset(db, { buffer, kind, contentType: mime, extension, fileName, by }) {
  const path = `library/${randomUUID()}.${extension}`;
  const { error } = await db.storage.from(BUCKET).upload(path, buffer, { contentType: mime, upsert: false });
  if (error) throw error;
  return check(await db.from('industry_content_asset').insert({
    kind, content_type: mime, storage_path: path, file_name: fileName.slice(0, 200), uploaded_by_email: by,
  }).select('id').single()).id;
}

async function makeDocument(db, { industry, title, document, by }) {
  const sections = documentSections(document);
  if (!sections.length) return null;
  const { buildResourcePdfBuffer } = await import('../../demo-seeds/resource-pdfs.mjs');
  const orgName = industry.story_profile.organisationName;
  const buffer = buildResourcePdfBuffer({ title, sections }, { orgName, footer: `${orgName} — fictional sample document` });
  return storeAsset(db, {
    buffer, by, kind: 'document', contentType: 'application/pdf', extension: 'pdf',
    fileName: `${title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'document'}.pdf`,
  });
}

const stored = (item) => {
  cleanHtml(item);
  return { ...item, refs: itemRefs(item.type, item.content) };
};

async function writeText(db, ai, { job, step, industry, items, by }) {
  const have = new Set(items.map((i) => i.library_key));
  const missing = step.keys.filter((key) => !have.has(key));
  if (!missing.length) return { status: 'done', created: step.keys.length };

  const people = isPersonType(step.type) ? allocatePeople(items, missing.length) : null;
  const raw = await callProvider(db, ai, 'json', itemPrompt({
    industry, items, guidance: job.options.guidance, type: step.type, count: missing.length, people,
  }));
  const entries = parseJson(raw)?.items;
  const existing = [...items];
  const errors = [];
  let created = step.keys.length - missing.length;
  for (const [index, key] of missing.entries()) {
    const entry = Array.isArray(entries) ? entries[index] : null;
    if (!entry) { errors.push('The AI returned fewer items than asked for'); continue; }
    const { item, needsDocument, error } = readGenerated(entry, {
      type: step.type, existing, ownName: industry.story_profile.organisationName, appearance: people?.[index],
    });
    if (error) { errors.push(error); continue; }
    let complete = true;
    for (const fieldKey of needsDocument) {
      item.content[fieldKey] = await makeDocument(db, { industry, title: item.title, document: entry.document, by });
      complete &&= Boolean(item.content[fieldKey]);
    }
    if (!complete) { errors.push(`“${item.title}” came without its document`); continue; }
    const row = { ...stored(item), library_key: key };
    const result = await db.from('industry_content_item').insert({
      ...row, status: 'inactive', industry_id: industry.id, creation_method: 'ai', created_by_email: by, updated_by_email: by,
    }).select('id').single();
    if (result.error?.code !== '23505') check(result);
    existing.push(row);
    created += 1;
  }
  return errors.length
    ? { status: 'failed', created, error: [...new Set(errors)].slice(0, 3).join('; ') }
    : { status: 'done', created };
}

const failed = (error) => ({ status: 'failed', error });
const EDITED = 'The item was changed after the run started, so it was not overwritten';

async function saveOver(db, item, patch, by) {
  const rows = check(await db.from('industry_content_item')
    .update({ ...patch, revision: item.revision + 1, updated_by_email: by, updated_at: now() })
    .eq('id', item.id).eq('revision', item.revision).select('revision'));
  return rows?.[0]?.revision ?? null;
}

async function rewrite(db, ai, { job, step, industry, items, by }) {
  const target = items.find((i) => i.library_key === step.key);
  if (!target) return failed('The item no longer exists');
  if (target.revision !== step.revision) return failed(EDITED);
  if (target.status === 'active' && !job.options.confirmOverwrite) return failed('The item is approved and was not overwritten');

  const appearance = describePeople(items).get(target.library_key);
  const raw = await callProvider(db, ai, 'json', itemPrompt({
    industry, items, guidance: job.options.guidance, type: step.type, count: 1, target,
    writeText: step.text, writeDocument: step.document, people: appearance ? [appearance] : null,
  }));
  const entry = parseJson(raw)?.items?.[0];
  if (!entry) return failed('The AI returned nothing usable');
  const others = items.filter((i) => i.id !== target.id);
  // A new document replaces the old one; everything else about the files stays.
  const keep = { ...target, content: { ...target.content } };
  if (step.document) assetFields(step.type, 'document').forEach((f) => delete keep.content[f.key]);
  const source = step.text ? entry : { title: target.title, content: target.content, document: entry.document };
  const { item, needsDocument, error } = readGenerated(source, {
    type: step.type, existing: others, ownName: industry.story_profile.organisationName, keep, appearance,
  });
  if (error) return failed(error);
  for (const fieldKey of needsDocument) {
    item.content[fieldKey] = await makeDocument(db, { industry, title: item.title, document: entry.document, by });
    if (!item.content[fieldKey]) return failed('The AI did not return a document');
  }
  const { type: _type, ...patch } = stored(item);
  const revision = await saveOver(db, target, { ...patch, status: 'inactive', creation_method: 'ai' }, by);
  return revision ? { status: 'done', title: item.title, revision } : failed(EDITED);
}

/** A new item in the place of an old one. Nothing changes unless it is usable. */
async function replace(db, ai, { job, step, industry, items, by }) {
  const target = items.find((i) => i.library_key === step.key);
  if (!target) return failed('The item no longer exists');
  if (target.revision !== step.revision) return failed(EDITED);
  if (target.status === 'active' && !job.options.confirmOverwrite) return failed('The item is approved and was not overwritten');

  const raw = await callProvider(db, ai, 'json', itemPrompt({
    industry, items, guidance: job.options.guidance, type: step.type, count: 1, replacing: target,
    people: step.appearance ? [step.appearance] : null,
  }));
  const entry = parseJson(raw)?.items?.[0];
  if (!entry) return failed('The AI returned nothing usable');
  // Links and package level stay. Old pictures go when new ones are coming.
  const kept = contentType(step.type).fields
    .filter((f) => f.kind === 'ref' || f.kind === 'refs' || (f.kind === 'asset' && f.assetKind === 'image' && !step.images))
    .filter((f) => target.content[f.key] !== undefined)
    .map((f) => [f.key, target.content[f.key]]);
  const { item, needsDocument, error } = readGenerated(entry, {
    type: step.type, existing: items.filter((i) => i.id !== target.id), ownName: industry.story_profile.organisationName,
    keep: { content: Object.fromEntries(kept), min_level: target.min_level }, appearance: step.appearance || null,
  });
  if (error) return failed(error);
  for (const fieldKey of needsDocument) {
    item.content[fieldKey] = await makeDocument(db, { industry, title: item.title, document: entry.document, by });
    if (!item.content[fieldKey]) return failed('The AI did not return a document');
  }
  const { type: _type, ...patch } = stored(item);
  const revision = await saveOver(db, target, { ...patch, status: 'inactive', creation_method: 'ai' }, by);
  return revision ? { status: 'done', title: item.title, revision } : failed(EDITED);
}

async function illustrate(db, ai, { job, step, industry, items, by }) {
  // An item that was not replaced keeps the picture it has.
  if (step.after && job.steps.find((s) => s.id === step.after)?.status !== 'done') return { status: 'skipped' };
  let item = items.find((i) => i.library_key === step.key);
  if (!item) return { status: 'skipped' };
  // Never drawn: this sponsor uses its organisation's logo.
  if (step.field === 'logo' && sponsorOrganisation(item, items)) return { status: 'skipped' };
  // Why the picture may not be attached, judged on the item as it is now.
  const blocked = (current) => {
    if (current.status === 'active' && !job.options.confirmOverwrite && !job.options.fillImages) return failed('The item is approved, so no image was added');
    if (step.replace && current.revision !== step.revision) return failed(EDITED);
    if (!step.replace && current.content[step.field]) return { status: 'done' };
    return null;
  };
  const before = blocked(item);
  if (before) return before;

  // Kept on the item, so the owner can see what the photo was drawn from and correct it.
  const appearance = step.field === 'photo' ? describePeople(items).get(step.key) : null;
  const subject = appearance ? { ...item, content: { ...item.content, ...appearance } } : item;
  const { buffer, contentType: mime, extension } = await callProvider(db, ai, 'image', imagePrompt({ industry, item: subject, field: step.field, items }));
  const assetId = await storeAsset(db, { buffer, by, kind: 'image', contentType: mime, extension, fileName: `${step.key}.${extension}` });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    item = check(await db.from('industry_content_item').select('*').eq('id', item.id).maybeSingle());
    if (!item) return { status: 'skipped' };
    const stop = blocked(item);
    if (stop) return stop;
    const patch = { content: { ...appearance, ...item.content, [step.field]: assetId } };
    if (step.replace) patch.status = 'inactive';
    const revision = await saveOver(db, item, patch, by);
    if (revision) return { status: 'done', revision };
  }
  return failed(EDITED);
}

const RUNNERS = { text: writeText, rewrite, replace, image: illustrate };

/** Do the next step of a run. The client calls this until the run stops. */
async function runGeneration(db, body, by, ai) {
  let job = await findJob(db, body.jobId);
  if (job.status !== 'running') return { job: jobSummary(job) };
  needAi(ai);
  if (job.lease_until && job.lease_until > now()) return { job: jobSummary(job), busy: true };
  const step = job.steps.find((s) => s.status === 'running') || job.steps.find((s) => s.status === 'pending');
  if (!step) return { job: jobSummary(await change(db, job.id, (j) => ({ status: settled(j.steps), lease_until: null }))) };

  const update = (id, patch) => (j) => {
    const steps = j.steps.map((s) => (s.id === id ? { ...s, ...patch } : s))
      // Later steps on a rewritten item expect the revision the run itself made.
      .map((s) => (patch.revision && s.status === 'pending' && s.key && s.key === step.key ? { ...s, revision: patch.revision } : s));
    return { steps, lease_until: null, updated_by_email: by, ...(j.status === 'running' ? { status: settled(steps) } : {}) };
  };
  // A step that keeps dying without an answer is given up on.
  if (step.status === 'running' && step.attempts >= MAX_ATTEMPTS) {
    return { job: jobSummary(await change(db, job.id, update(step.id, failed('Timed out repeatedly')))) };
  }
  const claimed = await swap(db, job, {
    steps: job.steps.map((s) => (s.id === step.id ? { ...s, status: 'running', attempts: s.attempts + 1 } : s)),
    lease_until: new Date(Date.now() + LEASE_MS).toISOString(),
  });
  if (!claimed) return { job: jobSummary(await findJob(db, job.id)), busy: true };
  job = claimed;

  let outcome;
  try {
    const industry = await findIndustry(db, job.industry_id);
    const items = await allItems(db, industry.id);
    items.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    outcome = await RUNNERS[step.kind](db, ai, { job, step, industry, items, by });
  } catch (error) {
    if (error instanceof ProviderDown) {
      job = await change(db, job.id, update(step.id, { status: 'pending', attempts: step.attempts }));
      return { job: jobSummary(job), pause: true, message: error.message };
    }
    if (!(error instanceof LibraryError)) console.error('[industry generation] step', error.message);
    outcome = failed(error instanceof LibraryError ? error.message : 'Could not save the result');
  }
  job = await change(db, job.id, update(step.id, { error: undefined, ...outcome }));
  return { job: jobSummary(job) };
}

async function cancelGeneration(db, body, by) {
  const job = await change(db, uuid(body.jobId, 'run'), (j) => (j.status === 'running' ? { status: 'cancelled', updated_by_email: by } : {}));
  return { job: jobSummary(job) };
}

async function retryGeneration(db, body, by) {
  const current = await findJob(db, body.jobId);
  if (current.status !== 'completed_with_errors') refuse('There is nothing to retry.', 409);
  const retried = new Set(current.steps.filter((s) => s.status === 'failed').flatMap((s) => s.keys || []));
  const steps = current.steps.map((s) => (s.status === 'failed' || (s.status === 'skipped' && retried.has(s.key))
    ? { ...s, status: 'pending', attempts: 0, error: undefined } : s));
  const result = await db.from('industry_generation_job')
    .update({ steps, status: 'running', revision: current.revision + 1, updated_by_email: by, updated_at: now() })
    .eq('id', current.id).eq('revision', current.revision).select('*');
  if (result.error?.code === '23505') oneAtATime();
  const saved = check(result);
  if (!saved?.length) refuse('Someone else changed this. Reload and try again.', 409);
  return { job: jobSummary(saved[0]) };
}

export const GENERATION_ACTIONS = {
  save_story_profile: saveStoryProfile,
  draft_story_profile: draftStoryProfile,
  start_generation: startGeneration,
  run_generation: runGeneration,
  cancel_generation: cancelGeneration,
  retry_generation: retryGeneration,
};
