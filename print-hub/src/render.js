// Rendering through the vendored shared badge renderer (the same code the
// iConnect admin preview and print-job generation use). The core renders;
// adapters only receive finished output in the formats they ask for.
import { createHash } from 'node:crypto';
import {
  BadgeTemplateError, badgeSampleValues, buildRenderPayload, defaultBadgeDefinition, renderBadge, validateRenderPayload,
} from '../vendor/badgeRenderer/index.js';

export { BadgeTemplateError, validateRenderPayload };

/** Errors that will never succeed on retry (bad payload, missing fonts). */
export function classifyRenderError(error) {
  if (error?.code === 'BADGE_FONT_UNAVAILABLE') return { code: 'BADGE_FONT_UNAVAILABLE', message: error.message, retryable: false };
  if (error instanceof BadgeTemplateError) return { code: 'INVALID_RENDER_PAYLOAD', message: error.message, retryable: false };
  return { code: 'RENDER_FAILED', message: String(error?.message || error).slice(0, 300), retryable: true };
}

export function valuesDigest(payload) {
  const values = payload?.values || {};
  const sorted = Object.fromEntries(Object.keys(values).sort().map(key => [key, values[key]]));
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

/**
 * @param {object} payload immutable render payload from iConnect
 * @param {{ renderFormats: string[], renderTarget?: string, dpi?: number|null }} capabilities
 */
export async function renderForPrinter(payload, capabilities) {
  const renders = {};
  for (const format of capabilities.renderFormats) {
    renders[format] = await renderBadge(payload, {
      format, target: capabilities.renderTarget || 'print', ...(format === 'png' && capabilities.dpi ? { dpi: capabilities.dpi } : {}),
    });
  }
  return renders;
}

/** Fictional local test badge (brief section 29): never attendee data. */
export function localTestPayload() {
  const definition = defaultBadgeDefinition();
  return buildRenderPayload({
    template: { id: null, version: null, name: 'iConnect Print Hub local test' },
    definition,
    values: badgeSampleValues({
      first_name: 'Jane', last_name: 'Example', full_name: 'Jane Example', organisation: 'Example Organisation',
      job_title: 'ICONNECT TEST BADGE', registration_type: 'TEST PRINT', attendee_number: 'TEST-PRINT',
      event_name: 'iConnect Print Hub test', qr_code: 'TEST PRINT - NOT A CHECK-IN CODE',
    }),
  });
}
