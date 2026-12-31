/**
 * Industry Content Library: platform-owner reads and writes of the master
 * content. Nothing here touches workspace records. Changes are audited by the
 * database (migration 202801310001).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  INDUSTRY_ICONS, ITEM_STATUSES, contentType, industryCode, itemAssetIds, preflight, readItem,
} from '../../shared/industryContent.js';
import { normalizePersona } from '../../shared/onboardingOptions.js';
import { sanitizeSlotHtml } from './slotHtmlSanitizer.js';

export const BUCKET = 'industry-library';
const NOT_INSTALLED = new Set(['42P01', 'PGRST202', 'PGRST204', 'PGRST205', '42883']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 1000;

/** `extension: [kind, content type, largest size in MB]` */
const FILES = {
  png: ['image', 'image/png', 10],
  jpg: ['image', 'image/jpeg', 10],
  webp: ['image', 'image/webp', 10],
  pdf: ['document', 'application/pdf', 20],
  docx: ['document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 20],
  xlsx: ['document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 20],
  pptx: ['document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 20],
};

export class LibraryError extends Error {
  constructor(message, status = 400, code) { super(message); this.status = status; this.code = code; }
}
export const refuse = (message, status, code) => { throw new LibraryError(message, status, code); };

export function check({ data, error }) {
  if (!error) return data;
  if (NOT_INSTALLED.has(error.code)) refuse('The content library database update has not been installed yet.', 503, 'LIBRARY_NOT_INSTALLED');
  if (error.code === 'PT409') refuse(`${error.message}.`, 409);
  if (error.code === 'PT404') refuse(`${error.message}.`, 404);
  if (error.code === '23505') refuse('Another industry already has that name.', 409);
  throw error;
}

export const uuid = (value, what = 'record') => (UUID.test(value || '') ? value : refuse(`Choose a ${what}.`));
const uuids = (value) => (Array.isArray(value) && value.length && value.length <= 5000 && value.every((id) => UUID.test(id))
  ? [...new Set(value)] : refuse('Select at least one item.'));
const changedElsewhere = () => refuse('Someone else changed this. Reload and try again.', 409);

export const listIndustries = async (db) => check(await db.rpc('industry_content_overview')) || [];

export async function findIndustry(db, id) {
  const row = check(await db.from('industry').select('*').eq('id', uuid(id, 'industry')).maybeSingle());
  return row || refuse('That industry no longer exists.', 404);
}

export async function allItems(db, industryId) {
  const items = [];
  for (let from = 0; ; from += PAGE) {
    const rows = check(await db.from('industry_content_item').select('*')
      .eq('industry_id', industryId).order('id').range(from, from + PAGE - 1)) || [];
    items.push(...rows);
    if (rows.length < PAGE) return items;
  }
}

async function assetsById(db, ids) {
  const unique = [...new Set(ids)];
  const assets = [];
  for (let from = 0; from < unique.length; from += 100) {
    assets.push(...(check(await db.from('industry_content_asset')
      .select('id, kind, file_name, content_type').in('id', unique.slice(from, from + 100))) || []));
  }
  return assets;
}

const loadPlans = async (db) => check(await db.from('plan')
  .select('code, name, features, is_full_access').order('display_order')) || [];

export async function loadIndustryContent(db, industryId) {
  const industry = await findIndustry(db, industryId);
  const items = await allItems(db, industry.id);
  const assets = await assetsById(db, items.flatMap((i) => itemAssetIds(i.type, i.content)));
  items.sort((a, b) => a.title.localeCompare(b.title, 'en-GB'));
  return { industry, items, assets, plans: await loadPlans(db) };
}

export async function runPreflight(db, industryId, planCode) {
  const { items, assets, plans } = await loadIndustryContent(db, industryId);
  const plan = planCode ? plans.find((p) => p.code === planCode) || refuse('Choose a package.') : null;
  return { checked: items.length, issues: preflight(items, { assetIds: assets.map((a) => a.id), plan }) };
}

export async function loadAudit(db, industryId) {
  return check(await db.from('industry_content_audit')
    .select('id, entity, action, title, actor_email, created_at')
    .eq('industry_id', uuid(industryId, 'industry')).order('id', { ascending: false }).limit(100)) || [];
}

function industryFields(body) {
  const name = String(body.name || '').trim();
  const description = String(body.description || '').trim();
  if (!name || name.length > 80) refuse('Name must be between 1 and 80 characters.');
  if (description.length > 200) refuse('Description must be 200 characters or fewer.');
  const icon = INDUSTRY_ICONS.includes(body.icon) ? body.icon : 'MoreHorizontal';
  return { name, description, icon };
}

/** A code nothing else uses. Old wizard codes stay reserved for what they mean. */
async function freeCode(db, name) {
  const base = industryCode(name);
  if (base.length < 2) refuse('Use a name with at least two letters or numbers.');
  const taken = new Set((check(await db.from('industry').select('code')) || []).map((r) => r.code));
  let code = base;
  for (let n = 2; taken.has(code) || normalizePersona(code) !== code; n += 1) code = `${base}_${n}`;
  return code;
}

async function createIndustry(db, body, by) {
  const fields = industryFields(body);
  const row = check(await db.from('industry').insert({
    ...fields, code: await freeCode(db, fields.name), active: body.active === true, updated_by_email: by,
  }).select('id').single());
  return { id: row.id };
}

async function updateIndustry(db, body, by) {
  const fields = industryFields(body);
  if (!Number.isInteger(body.revision)) refuse('Reload and try again.');
  const saved = check(await db.from('industry').update({
    ...fields, revision: body.revision + 1, updated_by_email: by, updated_at: new Date().toISOString(),
  }).eq('id', uuid(body.id, 'industry')).eq('revision', body.revision).select('id'));
  if (!saved?.length) changedElsewhere();
  return { id: body.id };
}

async function setIndustryActive(db, body, by) {
  if (typeof body.active !== 'boolean') refuse('Choose on or off.');
  const current = await findIndustry(db, body.id);
  const saved = check(await db.from('industry').update({
    active: body.active, revision: current.revision + 1, updated_by_email: by, updated_at: new Date().toISOString(),
  }).eq('id', current.id).eq('revision', current.revision).select('id'));
  if (!saved?.length) changedElsewhere();
  return { active: body.active };
}

async function duplicateIndustry(db, body, by) {
  const { name } = industryFields(body);
  const id = check(await db.rpc('industry_duplicate', {
    p_source: uuid(body.id, 'industry'), p_code: await freeCode(db, name), p_name: name, p_actor: by,
  }));
  return { id };
}

const newLibraryKey = (type) => `${type}-${randomBytes(6).toString('hex')}`;

/** Stored rich text is cleaned once, here, so later readers can rely on it. */
export function cleanHtml(item) {
  for (const field of contentType(item.type).fields) {
    if (field.kind === 'richtext' && item.content[field.key]) item.content[field.key] = sanitizeSlotHtml(item.content[field.key]);
  }
}

async function saveItem(db, body, by) {
  const input = body.item || {};
  const industry = await findIndustry(db, body.industryId);
  const { item, error } = readItem(input);
  if (error) refuse(error);
  cleanHtml(item);

  const assets = await assetsById(db, itemAssetIds(item.type, item.content));
  for (const field of contentType(item.type).fields) {
    const id = field.kind === 'asset' && item.content[field.key];
    if (id && !assets.some((a) => a.id === id && a.kind === field.assetKind)) refuse(`${field.label}: upload the file again.`);
  }

  const row = { ...item, updated_by_email: by, updated_at: new Date().toISOString() };
  if (!input.id) {
    // Creation method is set by the server: anything saved here was written by hand.
    return { id: check(await db.from('industry_content_item').insert({
      ...row, industry_id: industry.id, library_key: newLibraryKey(item.type), creation_method: 'manual', created_by_email: by,
    }).select('id').single()).id };
  }
  if (!Number.isInteger(input.revision)) refuse('Reload and try again.');
  delete row.type; // an item never changes type: others link to it as that type
  const saved = check(await db.from('industry_content_item').update({ ...row, revision: input.revision + 1 })
    .eq('id', uuid(input.id, 'content item')).eq('industry_id', industry.id).eq('type', item.type)
    .eq('revision', input.revision).select('id'));
  if (!saved?.length) changedElsewhere();
  return { id: input.id };
}

async function duplicateItem(db, body, by) {
  const source = check(await db.from('industry_content_item').select('*')
    .eq('id', uuid(body.id, 'content item')).eq('industry_id', uuid(body.industryId, 'industry')).maybeSingle())
    || refuse('That item no longer exists.', 404);
  const content = { ...source.content };
  // Two pages cannot share one web address.
  if (source.type === 'web_page') content.slug = `${String(content.slug).slice(0, 70)}-${randomBytes(3).toString('hex')}`;
  // A member's title is their name, so the copy is told apart by surname.
  if (source.type === 'member') content.lastName = `${String(content.lastName).slice(0, 72)} (copy)`;
  const title = contentType(source.type)?.titleFrom
    ? contentType(source.type).titleFrom.map((key) => content[key]).join(' ').slice(0, 200)
    : `${source.title.slice(0, 193)} (copy)`;
  const row = check(await db.from('industry_content_item').insert({
    industry_id: source.industry_id, library_key: newLibraryKey(source.type), type: source.type, title, content,
    refs: source.refs, status: 'inactive', min_level: source.min_level, creation_method: source.creation_method,
    created_by_email: by, updated_by_email: by,
  }).select('id').single());
  return { id: row.id };
}

async function setStatus(db, body, by) {
  if (!ITEM_STATUSES.includes(body.status)) refuse('Choose active or inactive.');
  const changed = check(await db.rpc('industry_content_set_status', {
    p_industry: uuid(body.industryId, 'industry'), p_ids: uuids(body.ids), p_status: body.status, p_actor: by,
  }));
  return { changed };
}

async function deleteItems(db, body, by) {
  const deleted = check(await db.rpc('industry_content_delete', {
    p_industry: uuid(body.industryId, 'industry'), p_ids: uuids(body.ids), p_actor: by,
  }));
  return { deleted };
}

async function uploadUrl(db, body) {
  const extension = Object.keys(FILES).find((key) => FILES[key][1] === body.contentType);
  if (!extension) refuse('Upload a PNG, JPG, WebP, PDF, Word, Excel or PowerPoint file.');
  const megabytes = FILES[extension][2];
  if (!(body.size > 0 && body.size <= megabytes * 1024 * 1024)) refuse(`The file must be ${megabytes} MB or smaller.`);
  const path = `library/${randomUUID()}.${extension}`;
  const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error) throw error;
  return { uploadUrl: data.signedUrl, path };
}

async function registerAsset(db, body, by) {
  const match = /^library\/[0-9a-f-]{36}\.([a-z]+)$/.exec(String(body.path || ''));
  const file = match && FILES[match[1]];
  if (!file) refuse('Upload the file again.');
  const { error } = await db.storage.from(BUCKET).createSignedUrl(body.path, 60);
  if (error) refuse('The file did not finish uploading. Please try again.');
  const asset = check(await db.from('industry_content_asset').insert({
    kind: file[0], content_type: file[1], storage_path: body.path, uploaded_by_email: by,
    file_name: String(body.fileName || `file.${match[1]}`).slice(0, 200),
  }).select('id, kind, file_name, content_type').single());
  return { asset };
}

async function assetUrl(db, body) {
  const asset = check(await db.from('industry_content_asset').select('storage_path')
    .eq('id', uuid(body.id, 'file')).maybeSingle()) || refuse('That file no longer exists.', 404);
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(asset.storage_path, 600);
  if (error) refuse('That file is missing from storage.', 404);
  return { url: data.signedUrl };
}

/** Links for many pictures at once, for the thumbnails in the content list. */
async function assetUrls(db, body) {
  const ids = uuids(body.ids);
  if (ids.length > 100) refuse('Ask for 100 files or fewer at a time.');
  const assets = check(await db.from('industry_content_asset').select('id, storage_path').in('id', ids)) || [];
  if (!assets.length) return { urls: {} };
  const { data, error } = await db.storage.from(BUCKET).createSignedUrls(assets.map((a) => a.storage_path), 3600);
  if (error) throw error;
  const signed = new Map((data || []).filter((d) => !d.error && d.signedUrl).map((d) => [d.path, d.signedUrl]));
  // A file missing from storage is null, so the list can say so.
  return { urls: Object.fromEntries(assets.map((a) => [a.id, signed.get(a.storage_path) || null])) };
}

export const ACTIONS = {
  create_industry: createIndustry,
  update_industry: updateIndustry,
  set_industry_active: setIndustryActive,
  duplicate_industry: duplicateIndustry,
  save_item: saveItem,
  duplicate_item: duplicateItem,
  set_status: setStatus,
  delete_items: deleteItems,
  upload_url: uploadUrl,
  register_asset: registerAsset,
  asset_url: assetUrl,
  asset_urls: assetUrls,
};
