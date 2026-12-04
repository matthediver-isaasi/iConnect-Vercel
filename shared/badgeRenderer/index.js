// Shared badge renderer entry point (Node). Used by the admin preview API, by
// print-job payload generation and, vendored unchanged, by the Print Hub.
// Dependencies: pdf-lib, qrcode, sharp. No web-app imports.
import { createHash } from 'node:crypto';
import {
  BADGE_FIELD_KEYS, BADGE_RENDER_VERSION, BadgeTemplateError, MAX_BADGE_ASSET_BYTES,
  normalizeBadgeDefinition, referencedBadgeAssets, requiredBadgeFields,
} from './contract.js';
import { layoutBadge } from './layout.js';
import { renderLayoutToSvg } from './svg.js';
import { renderLayoutToPdf } from './pdf.js';
import { BadgeFontUnavailableError, badgePixelSize, renderLayoutToPng } from './png.js';

export * from './contract.js';
export { layoutBadge, badgePixelSize, BadgeFontUnavailableError };

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** Keep only string values for fields the definition actually uses. */
export function pickBadgeValues(definition, values = {}) {
  const output = {};
  for (const key of requiredBadgeFields(definition)) {
    const value = values?.[key];
    output[key] = value == null ? '' : String(value).slice(0, 2000);
  }
  return output;
}

/**
 * Build a render payload (contract documented in README.md).
 * @param {{ template: {id, version, name}, definition: object, values: object,
 *           assets?: Record<string, {mime_type, data_base64, sha256}> }} input
 */
export function buildRenderPayload({ template, definition, values, assets = {} }) {
  const normalized = normalizeBadgeDefinition(definition);
  const needed = referencedBadgeAssets(normalized);
  const payloadAssets = {};
  for (const ref of needed) {
    const asset = assets[ref.asset_id];
    if (!asset) throw new BadgeTemplateError(`image ${ref.asset_id} is not available`, 'assets');
    payloadAssets[ref.asset_id] = { mime_type: asset.mime_type, data_base64: asset.data_base64, sha256: asset.sha256 };
  }
  const payload = {
    render_version: BADGE_RENDER_VERSION,
    template: {
      id: template?.id ?? null,
      version: template?.version ?? null,
      name: template?.name ? String(template.name) : null,
    },
    definition: normalized,
    values: pickBadgeValues(normalized, values),
    assets: payloadAssets,
  };
  return validateRenderPayload(payload);
}

/** Validate a payload received from elsewhere (e.g. by the Print Hub). */
export function validateRenderPayload(payload) {
  if (!payload || typeof payload !== 'object') throw new BadgeTemplateError('Render payload must be an object');
  if (![1, BADGE_RENDER_VERSION].includes(payload.render_version)) {
    throw new BadgeTemplateError(`Unsupported render_version ${payload.render_version}; this renderer supports 1 and ${BADGE_RENDER_VERSION}`);
  }
  const definition = normalizeBadgeDefinition(payload.definition);
  const values = {};
  for (const [key, value] of Object.entries(payload.values || {})) {
    if (!BADGE_FIELD_KEYS.has(key)) throw new BadgeTemplateError(`unknown field "${key}"`, 'values');
    if (typeof value !== 'string') throw new BadgeTemplateError(`value for "${key}" must be a string`, 'values');
    values[key] = value;
  }
  const assets = {};
  for (const ref of referencedBadgeAssets(definition)) {
    const asset = payload.assets?.[ref.asset_id];
    if (!asset || !['image/png', 'image/jpeg'].includes(asset.mime_type) || typeof asset.data_base64 !== 'string') {
      throw new BadgeTemplateError(`image ${ref.asset_id} is missing or invalid`, 'assets');
    }
    const bytes = Buffer.from(asset.data_base64, 'base64');
    if (!bytes.length || bytes.length > MAX_BADGE_ASSET_BYTES) throw new BadgeTemplateError(`image ${ref.asset_id} has an invalid size`, 'assets');
    const digest = sha256(bytes);
    if (digest !== ref.asset_sha256 || (asset.sha256 && asset.sha256 !== digest)) {
      throw new BadgeTemplateError(`image ${ref.asset_id} failed its integrity check`, 'assets');
    }
    assets[ref.asset_id] = { mime_type: asset.mime_type, data_base64: asset.data_base64, sha256: digest };
  }
  return { render_version: payload.render_version, template: payload.template || {}, definition, values, assets };
}

/**
 * Render a payload.
 * @param {object} payload render payload
 * @param {{ format: 'svg'|'png'|'pdf', target?: 'preview'|'print', dpi?: number }} options
 * @returns {Promise<{ format, mime_type, body: Buffer|string, width_mm, height_mm, dpi?, pixel_width?, pixel_height?, report }>}
 */
export async function renderBadge(payload, { format = 'svg', target = 'preview', dpi } = {}) {
  const valid = validateRenderPayload(payload);
  const layout = layoutBadge(valid.definition, valid.values, { target, renderVersion: valid.render_version });
  const base = { width_mm: layout.width_mm, height_mm: layout.height_mm, report: layout.report };
  if (format === 'svg') return { ...base, format, mime_type: 'image/svg+xml', body: renderLayoutToSvg(layout, valid.assets) };
  if (format === 'png') {
    const resolution = Math.round(Number(dpi || valid.definition.print_profile.dpi));
    if (!Number.isFinite(resolution) || resolution < 36 || resolution > 1200) throw new BadgeTemplateError('dpi must be between 36 and 1200');
    const size = badgePixelSize(layout.width_mm, layout.height_mm, resolution);
    return { ...base, format, mime_type: 'image/png', dpi: resolution, pixel_width: size.width, pixel_height: size.height,
      body: await renderLayoutToPng(layout, valid.assets, resolution) };
  }
  if (format === 'pdf') {
    const title = [valid.template.name, valid.template.version ? `v${valid.template.version}` : null].filter(Boolean).join(' ') || 'Badge';
    return { ...base, format, mime_type: 'application/pdf', body: await renderLayoutToPdf(layout, valid.assets, { title }) };
  }
  throw new BadgeTemplateError(`Unsupported format ${format}`);
}
