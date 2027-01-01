/**
 * AI generation for the Industry Content Library: the parts the server and the
 * platform admin screens both need. Everything type-specific comes from the
 * content type registry, so a new type needs nothing here. Pure.
 */
import { CONTENT_TYPES, contentType, sponsorOrganisation, typeDependencies } from './industryContent.js';

const field = (key, label, max, extra = {}) => ({ key, label, max, ...extra });

/** The fictional organisation all of one industry's content is about. */
export const PROFILE_FIELDS = [
  field('organisationName', 'Fictional organisation name', 120, { required: true }),
  field('summary', 'What it is and does', 2000, { required: true, long: true }),
  field('audiences', 'Audiences', 1000, { long: true }),
  field('themes', 'Themes and current topics', 1000, { long: true }),
  field('tone', 'Tone of voice', 300),
  field('terminology', 'Terminology', 1000, { long: true }),
];

/** Optional steering for one run. */
export const GUIDANCE_FIELDS = [
  field('organisationType', 'Organisation type', 200),
  field('audience', 'Audience', 500),
  field('tone', 'Tone', 300),
  field('terminology', 'Terminology', 500),
  field('subject', 'Subject', 500),
  field('instructions', 'Extra instructions', 2000, { long: true }),
];

export function readText(fields, input) {
  return Object.fromEntries(fields
    .map((f) => [f.key, String(input?.[f.key] ?? '').trim().slice(0, f.max)])
    .filter(([, value]) => value));
}

export const profileProblem = (profile) => {
  const missing = PROFILE_FIELDS.find((f) => f.required && !String(profile?.[f.key] || '').trim());
  return missing ? `${missing.label} is required` : null;
};

export const MAX_PER_TYPE = 50;
export const MAX_PER_RUN = 200;

const DEFAULT_QUANTITY = {
  membership_benefit: 6, membership_type: 3, organisation: 5, member: 8, web_page: 5,
  resource_category: 3, news: 5, article: 3, resource: 4, event: 4,
  speaker: 4, sponsor: 4, conference: 1, conference_session: 6, registration: 0,
  course: 2, course_module: 3, lesson: 6, assessment: 2, assessment_question: 8, course_record: 0,
  member_group: 2, group_role: 8, discussion: 3, discussion_reply: 6, ask_suggestion: 10,
};
export const defaultQuantity = (key) => DEFAULT_QUANTITY[key] ?? 3;

export const assetFields = (key, assetKind) => (contentType(key)?.fields || [])
  .filter((f) => f.kind === 'asset' && f.assetKind === assetKind);

/** Picture fields that are still empty, across a library. */
export const missingImages = (items) => items.flatMap((item) => assetFields(item.type, 'image')
  .filter((field) => !item.content?.[field.key] && !sponsorOrganisation(item, items))
  .map((field) => ({ item, field: field.key })));

/** Document fields that apply to an item with this content. */
export const documentFields = (key, content) => assetFields(key, 'document')
  .filter((f) => !f.requiredWhen || content?.[f.requiredWhen[0]] === f.requiredWhen[1]);

/** Items written per provider call: long writing goes in smaller batches. */
export function batchSize(key) {
  if (assetFields(key, 'document').length) return 2;
  return contentType(key)?.fields.some((f) => f.kind === 'richtext') ? 3 : 8;
}

/** Registry types ordered so that anything linked to is written first. */
export function generationOrder() {
  const ordered = [];
  const seen = new Set();
  const visit = (key) => {
    if (seen.has(key) || !contentType(key)) return;
    seen.add(key);
    typeDependencies(key).forEach(visit);
    ordered.push(key);
  };
  CONTENT_TYPES.forEach((t) => visit(t.key));
  return ordered;
}

/** Why these quantities cannot be generated, or null. */
export function quantityProblem(quantities, items) {
  const entries = Object.entries(quantities || {}).filter(([, n]) => n !== 0);
  if (!entries.length) return 'Choose at least one category';
  if (entries.some(([key, n]) => !contentType(key) || !Number.isInteger(n) || n < 0 || n > MAX_PER_TYPE)) {
    return `Each quantity must be a whole number from 0 to ${MAX_PER_TYPE}`;
  }
  if (entries.reduce((sum, [, n]) => sum + n, 0) > MAX_PER_RUN) return `One run can make at most ${MAX_PER_RUN} items`;
  for (const [key] of entries) {
    const needed = contentType(key).fields.find((f) => f.required && f.refType
      && ![f.refType].flat().some((type) => quantities[type] || items.some((i) => i.type === type)));
    if (needed) {
      return `${contentType(key).plural} need a ${contentType([needed.refType].flat()[0]).label.toLowerCase()} first: include that category too`;
    }
  }
  return null;
}
