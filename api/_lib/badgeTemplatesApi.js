// Badge template admin API. Tenant-scoped, gated by events.badge-templates.
// Templates have one editable draft; publishing appends an immutable version.
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { supabase as defaultSupabase } from './database.js';
import { getTenantContext } from './tenantContext.js';
import { isResourceExcluded } from './roleVisibility.js';
import {
  BADGE_RENDER_VERSION, BadgeTemplateError, MAX_BADGE_ASSET_BYTES, badgeSampleValues, buildRenderPayload,
  defaultBadgeDefinition, normalizeBadgeDefinition, referencedBadgeAssets, renderBadge, requiredBadgeFields,
} from '../../shared/badgeRenderer/index.js';
import { BadgeResolutionError, resolveBadgeFieldsForAttendee } from './badgeFieldResolver.js';

export const BADGE_TEMPLATE_CAPABILITY = 'events.badge-templates';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEMPLATE_COLUMNS = 'id, tenant_id, name, description, draft_definition, draft_revision, current_version, archived_at, created_by, updated_by, created_at, updated_at';
const VERSION_SUMMARY = 'id, template_id, version, name, definition_sha256, render_version, published_by, published_at';
const MAX_ASSET_PIXELS = 16 * 1024 * 1024;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
export const definitionSha256 = definition => createHash('sha256').update(canonicalJson(definition)).digest('hex');

async function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body || '{}'); } catch { throw new HttpError(400, 'Invalid JSON request body'); }
  }
  if (!(req.headers?.['content-type'] || '').includes('application/json')) return {};
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) throw new HttpError(413, 'Request body is too large');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { throw new HttpError(400, 'Invalid JSON request body'); }
}

const actor = context => (context.memberId ? `member:${context.memberId}` : `tenant_user:${context.tenantUserId}`);

export async function authorizeBadgeTemplates(req, { db, getContext }) {
  const context = await getContext(req);
  if (!context?.isAuthenticated || !context.tenantId || context.tenantMismatch) throw new HttpError(401, 'Authentication required');
  // Tenant-dashboard status is not this capability: a real, configurable role is required.
  if (!context.roleId) throw new HttpError(403, 'Badge template access required');
  const { data: role, error } = await db.from('role').select('excluded_features')
    .eq('id', context.roleId).eq('tenant_id', context.tenantId).maybeSingle();
  if (error || !role) throw new HttpError(403, 'Badge template access required');
  const exclusions = [
    ...(Array.isArray(role.excluded_features) ? role.excluded_features : []),
    ...(Array.isArray(context.memberExcludedFeatures) ? context.memberExcludedFeatures : []),
  ];
  if (isResourceExcluded(exclusions, BADGE_TEMPLATE_CAPABILITY)) throw new HttpError(403, 'Badge template access required');
  return context;
}

function dbError(error, fallback = 'Badge template request failed') {
  if (error?.code === 'PT409') return new HttpError(409, error.message || 'This badge template changed elsewhere. Reload and try again.');
  if (error?.code === 'P0002') return new HttpError(404, 'Badge template not found');
  if (error?.code === '42P01' || error?.code === 'PGRST205') return new HttpError(503, 'Badge templates are not installed yet. Ask the platform owner to apply the badge template migration.');
  return new HttpError(500, fallback);
}

function validDefinition(input) {
  try { return normalizeBadgeDefinition(input); }
  catch (error) {
    if (error instanceof BadgeTemplateError) throw new HttpError(400, error.message);
    throw error;
  }
}

async function loadTemplate(db, tenantId, id) {
  if (!UUID.test(String(id || ''))) throw new HttpError(404, 'Badge template not found');
  const { data, error } = await db.from('badge_template').select(TEMPLATE_COLUMNS).eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  if (error) throw dbError(error);
  if (!data) throw new HttpError(404, 'Badge template not found');
  return data;
}

async function loadVersion(db, tenantId, templateId, version) {
  const number = Number(version);
  if (!Number.isInteger(number) || number < 1) throw new HttpError(400, 'Choose a published version');
  const { data, error } = await db.from('badge_template_version').select(`${VERSION_SUMMARY}, definition`)
    .eq('tenant_id', tenantId).eq('template_id', templateId).eq('version', number).maybeSingle();
  if (error) throw dbError(error);
  if (!data) throw new HttpError(404, `Version ${number} was not found`);
  return data;
}

async function listVersions(db, tenantId, templateId) {
  const { data, error } = await db.from('badge_template_version').select(VERSION_SUMMARY)
    .eq('tenant_id', tenantId).eq('template_id', templateId).order('version', { ascending: false });
  if (error) throw dbError(error);
  return data || [];
}

async function loadAssets(db, tenantId, definition) {
  const refs = referencedBadgeAssets(definition);
  if (!refs.length) return {};
  const { data, error } = await db.from('badge_template_asset').select('id, sha256, mime_type, content_base64')
    .eq('tenant_id', tenantId).in('id', refs.map(ref => ref.asset_id));
  if (error) throw dbError(error, 'Could not load badge images');
  const byId = new Map((data || []).map(row => [row.id, row]));
  const assets = {};
  for (const ref of refs) {
    const row = byId.get(ref.asset_id);
    if (!row || row.sha256 !== ref.asset_sha256) throw new HttpError(422, 'A badge image is missing. Upload it again and update the element.');
    assets[row.id] = { mime_type: row.mime_type, data_base64: row.content_base64, sha256: row.sha256 };
  }
  return assets;
}

export async function inspectBadgeImage(base64) {
  const bytes = Buffer.from(String(base64 || ''), 'base64');
  if (!bytes.length || bytes.length > MAX_BADGE_ASSET_BYTES) throw new HttpError(400, 'Choose a PNG or JPG image no larger than 2 MB.');
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_ASSET_PIXELS, failOn: 'warning' });
    const metadata = await image.metadata();
    if (!['png', 'jpeg'].includes(metadata.format) || (metadata.pages || 1) !== 1) throw new Error('format');
    await image.clone().raw().toBuffer();
    let output = bytes;
    if (metadata.orientation && metadata.orientation !== 1) output = await image.rotate().toBuffer();
    if (output.length > MAX_BADGE_ASSET_BYTES) throw new Error('size');
    const normalized = await sharp(output).metadata();
    return { bytes: output, sha256: createHash('sha256').update(output).digest('hex'),
      mime_type: metadata.format === 'png' ? 'image/png' : 'image/jpeg', width: normalized.width, height: normalized.height };
  } catch {
    throw new HttpError(400, 'The image could not be read. Upload a single PNG or JPG under 2 MB and 16 megapixels.');
  }
}

async function uploadAsset(db, context, body) {
  const image = await inspectBadgeImage(body?.data_base64);
  const row = { tenant_id: context.tenantId, sha256: image.sha256, mime_type: image.mime_type, width: image.width,
    height: image.height, byte_size: image.bytes.length, content_base64: image.bytes.toString('base64'),
    original_filename: body?.filename ? String(body.filename).slice(0, 200) : null, created_by: actor(context) };
  const inserted = await db.from('badge_template_asset').insert(row).select('id, sha256, mime_type, width, height').maybeSingle();
  if (!inserted.error) return inserted.data;
  if (inserted.error.code !== '23505') throw dbError(inserted.error, 'Could not save the image');
  const existing = await db.from('badge_template_asset').select('id, sha256, mime_type, width, height')
    .eq('tenant_id', context.tenantId).eq('sha256', image.sha256).maybeSingle();
  if (existing.error || !existing.data) throw dbError(existing.error, 'Could not save the image');
  return existing.data;
}

async function readAsset(db, tenantId, id) {
  if (!UUID.test(String(id || ''))) throw new HttpError(404, 'Image not found');
  const { data, error } = await db.from('badge_template_asset').select('id, mime_type, content_base64, sha256')
    .eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  if (error) throw dbError(error);
  if (!data) throw new HttpError(404, 'Image not found');
  return data;
}

async function listEvents(db, tenantId) {
  const [simple, complex] = await Promise.all([
    db.from('event').select('id, title, start_date').eq('tenant_id', tenantId).order('start_date', { ascending: false }).limit(200),
    db.from('complex_event').select('id, title, start_date').eq('tenant_id', tenantId).order('start_date', { ascending: false }).limit(200),
  ]);
  if (simple.error || complex.error) throw new HttpError(502, 'Could not load events');
  return [
    ...(simple.data || []).map(event => ({ ...event, kind: 'simple' })),
    ...(complex.data || []).map(event => ({ ...event, kind: 'complex' })),
  ].sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));
}

async function listAttendees(db, tenantId, query) {
  const kind = query.kind === 'complex' ? 'complex' : 'simple';
  if (!UUID.test(String(query.event_id || ''))) throw new HttpError(400, 'Choose an event');
  let request = db.from(kind === 'simple' ? 'booking' : 'complex_event_booking')
    .select('id, attendee_first_name, attendee_last_name, attendee_email, ticket_class_name, booking_reference, status')
    .eq('tenant_id', tenantId).eq('event_id', query.event_id).neq('status', 'cancelled')
    .order('attendee_last_name', { ascending: true }).order('id').limit(100);
  const search = String(query.search || '').replace(/[%_,()*\\]/g, ' ').trim().slice(0, 80);
  if (search) request = request.or(`attendee_first_name.ilike.%${search}%,attendee_last_name.ilike.%${search}%,booking_reference.ilike.%${search}%`);
  const { data, error } = await request;
  if (error) throw new HttpError(502, 'Could not load attendees');
  return (data || []).map(row => ({ ...row, kind }));
}

/**
 * Resolve values for a render. source: { type: 'test', values } | { type: 'attendee', kind, booking_id }.
 */
async function resolveValues({ db, context, definition, source, req, resolveAttendee }) {
  const fields = requiredBadgeFields(definition);
  if (!source || source.type === 'test') return { values: badgeSampleValues(source?.values || {}), notes: [], attendee: null };
  if (source.type !== 'attendee') throw new HttpError(400, 'Choose test data or an attendee');
  try {
    return await resolveAttendee({ db, tenantId: context.tenantId, kind: source.kind, bookingId: source.booking_id, fields, req });
  } catch (error) {
    if (error instanceof BadgeResolutionError) throw new HttpError(error.status, error.message);
    throw error;
  }
}

async function buildPayload({ db, context, template, version, definition, source, req, resolveAttendee }) {
  const resolved = await resolveValues({ db, context, definition, source, req, resolveAttendee });
  const assets = await loadAssets(db, context.tenantId, definition);
  const payload = buildRenderPayload({
    template: { id: template.id, version: version ?? null, name: template.name }, definition, values: resolved.values, assets,
  });
  return { payload, resolved };
}

function sendRender(res, rendered, resolved) {
  res.setHeader('Content-Type', rendered.mime_type);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Badge-Report', Buffer.from(JSON.stringify({ ...rendered.report, notes: resolved.notes,
    width_mm: rendered.width_mm, height_mm: rendered.height_mm, pixel_width: rendered.pixel_width ?? null,
    pixel_height: rendered.pixel_height ?? null, dpi: rendered.dpi ?? null })).toString('base64'));
  res.status(200).send(rendered.body);
}

function presentTemplate(template, versions) {
  return { ...template, versions };
}

async function handleCollection({ req, res, db, context }) {
  const action = req.query?.action || '';
  if (req.method === 'GET' && !action) {
    let query = db.from('badge_template').select('id, name, description, draft_revision, current_version, archived_at, updated_at')
      .eq('tenant_id', context.tenantId).order('name').order('id');
    query = req.query?.archived === '1' ? query.not('archived_at', 'is', null) : query.is('archived_at', null);
    const { data, error } = await query;
    if (error) throw dbError(error);
    return res.status(200).json({ templates: data || [] });
  }
  if (req.method === 'GET' && action === 'events') return res.status(200).json({ events: await listEvents(db, context.tenantId) });
  if (req.method === 'GET' && action === 'attendees') return res.status(200).json({ attendees: await listAttendees(db, context.tenantId, req.query || {}) });
  if (req.method === 'GET' && action === 'asset') {
    const asset = await readAsset(db, context.tenantId, req.query?.id);
    res.setHeader('Content-Type', asset.mime_type);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    return res.status(200).send(Buffer.from(asset.content_base64, 'base64'));
  }
  if (req.method === 'POST' && action === 'asset') {
    const body = await readJsonBody(req);
    return res.status(201).json({ asset: await uploadAsset(db, context, body) });
  }
  if (req.method === 'POST' && !action) {
    const body = await readJsonBody(req);
    const name = String(body?.name || '').trim();
    if (!name || name.length > 120) throw new HttpError(400, 'Enter a template name of up to 120 characters');
    const definition = body?.definition ? validDefinition(body.definition) : defaultBadgeDefinition();
    const { data, error } = await db.from('badge_template').insert({
      tenant_id: context.tenantId, name, description: body?.description ? String(body.description).slice(0, 1000) : null,
      draft_definition: definition, created_by: actor(context), updated_by: actor(context),
    }).select(TEMPLATE_COLUMNS).single();
    if (error) throw dbError(error, 'Could not create the badge template');
    return res.status(201).json({ template: presentTemplate(data, []) });
  }
  throw new HttpError(405, 'Method not allowed');
}

async function handleItem({ req, res, db, context, resolveAttendee }) {
  const id = req.query?.id;
  const action = req.query?.action || '';
  const template = await loadTemplate(db, context.tenantId, id);
  if (req.method === 'GET' && !action) {
    return res.status(200).json({ template: presentTemplate(template, await listVersions(db, context.tenantId, template.id)) });
  }
  if (req.method === 'GET' && action === 'version') {
    return res.status(200).json({ version: await loadVersion(db, context.tenantId, template.id, req.query?.version) });
  }
  if (req.method === 'PATCH' && !action) {
    const body = await readJsonBody(req);
    const name = String(body?.name ?? template.name).trim();
    if (!name || name.length > 120) throw new HttpError(400, 'Enter a template name of up to 120 characters');
    const definition = validDefinition(body?.definition ?? template.draft_definition);
    await loadAssets(db, context.tenantId, definition); // every referenced image must belong to this tenant
    const { data, error } = await db.rpc('save_badge_template_draft', {
      p_tenant: context.tenantId, p_template: template.id, p_expected_revision: Number(body?.expected_revision),
      p_name: name, p_description: body?.description == null ? null : String(body.description).slice(0, 1000),
      p_definition: definition, p_actor: actor(context),
    });
    if (error) throw dbError(error, 'Could not save the badge template');
    const saved = Array.isArray(data) ? data[0] : data;
    return res.status(200).json({ template: presentTemplate(saved, await listVersions(db, context.tenantId, template.id)) });
  }
  if (req.method === 'POST' && action === 'publish') {
    const body = await readJsonBody(req);
    const definition = validDefinition(template.draft_definition);
    if (canonicalJson(definition) !== canonicalJson(template.draft_definition)) {
      throw new HttpError(409, 'The draft must be saved again before publishing.');
    }
    await loadAssets(db, context.tenantId, definition);
    const { data, error } = await db.rpc('publish_badge_template', {
      p_tenant: context.tenantId, p_template: template.id, p_expected_revision: Number(body?.expected_revision),
      p_definition: template.draft_definition, p_definition_sha256: definitionSha256(definition),
      p_render_version: BADGE_RENDER_VERSION, p_actor: actor(context),
    });
    if (error) throw dbError(error, 'Could not publish the badge template');
    const version = Array.isArray(data) ? data[0] : data;
    return res.status(201).json({ version: { ...version, definition: undefined },
      template: presentTemplate(await loadTemplate(db, context.tenantId, template.id), await listVersions(db, context.tenantId, template.id)) });
  }
  if (req.method === 'POST' && (action === 'archive' || action === 'restore')) {
    const { data, error } = await db.from('badge_template').update({
      archived_at: action === 'archive' ? new Date().toISOString() : null, updated_by: actor(context), updated_at: new Date().toISOString(),
    }).eq('tenant_id', context.tenantId).eq('id', template.id).select(TEMPLATE_COLUMNS).single();
    if (error) throw dbError(error);
    return res.status(200).json({ template: presentTemplate(data, await listVersions(db, context.tenantId, template.id)) });
  }
  if (req.method === 'POST' && (action === 'preview' || action === 'payload')) {
    const body = await readJsonBody(req);
    let definition, versionNumber = null;
    if (body?.version != null) {
      const version = await loadVersion(db, context.tenantId, template.id, body.version);
      definition = validDefinition(version.definition);
      versionNumber = version.version;
    } else if (action === 'payload') {
      throw new HttpError(400, 'Print payloads can only be built from a published version');
    } else {
      // Unsaved editor state may be previewed; it is validated like a save.
      definition = validDefinition(body?.definition ?? template.draft_definition);
    }
    const { payload, resolved } = await buildPayload({ db, context, template, version: versionNumber, definition,
      source: body?.source, req, resolveAttendee });
    if (action === 'payload') return res.status(200).json({ payload, notes: resolved.notes });
    const format = ['png', 'pdf', 'svg'].includes(body?.format) ? body.format : 'png';
    const target = body?.target === 'print' ? 'print' : 'preview';
    const dpi = body?.dpi == null ? undefined : Math.min(600, Math.max(72, Number(body.dpi) || 150));
    const rendered = await renderBadge(payload, { format, target, dpi });
    return sendRender(res, rendered, resolved);
  }
  throw new HttpError(405, 'Method not allowed');
}

export function createBadgeTemplatesHandler(scope, dependencies = {}) {
  return async function badgeTemplatesHandler(req, res) {
    const db = dependencies.db || defaultSupabase;
    const getContext = dependencies.getContext || getTenantContext;
    const resolveAttendee = dependencies.resolveAttendee || resolveBadgeFieldsForAttendee;
    try {
      if (!db) throw new HttpError(503, 'Database unavailable');
      const context = await authorizeBadgeTemplates(req, { db, getContext });
      if (scope === 'collection') return await handleCollection({ req, res, db, context });
      return await handleItem({ req, res, db, context, resolveAttendee });
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      if (error?.code === 'BADGE_FONT_UNAVAILABLE') return res.status(503).json({ error: error.message, code: error.code });
      if (error instanceof BadgeTemplateError) return res.status(400).json({ error: error.message });
      console.error('[badge-templates]', error?.message || error);
      return res.status(500).json({ error: 'Badge template request failed' });
    }
  };
}
