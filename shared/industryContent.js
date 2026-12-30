/**
 * Industry Content Library: the one definition of every content type.
 * The server validates with it and the platform admin screens are drawn from it,
 * so a new type is added here and nowhere else. Pure.
 *
 * Items refer to each other by `library_key`, never by row id, so duplicating an
 * industry (and later copying into a workspace) keeps the links.
 */
import { PACKAGE_LEVELS } from './featureCatalogue.js';
import { computeEffectiveAccess, featureName } from './packageAccess.js';

export const INDUSTRY_ICONS = [
  'Landmark', 'Briefcase', 'FlaskConical', 'Heart', 'GraduationCap', 'Award', 'Users', 'MessageCircle',
  'Stethoscope', 'Building2', 'Globe', 'Leaf', 'Wrench', 'Scale', 'Palette', 'Trophy', 'MoreHorizontal',
];

export const CONTENT_MODULES = [
  { key: 'membership_crm', label: 'Membership and CRM' },
  { key: 'website_cms', label: 'Website and CMS' },
  { key: 'events', label: 'Events and conferences' },
];

const text = (key, label, extra = {}) => ({ key, label, kind: 'text', max: 200, ...extra });
const long = (key, label, extra = {}) => ({ key, label, kind: 'textarea', max: 2000, ...extra });
const rich = (key, label, extra = {}) => ({ key, label, kind: 'richtext', max: 50000, ...extra });
const whole = (key, label, min, max, extra = {}) => ({ key, label, kind: 'number', integer: true, min, max, ...extra });
const money = (key, label) => ({ key, label, kind: 'number', min: 0, max: 1000000 });
const choice = (key, label, options, extra = {}) => ({ key, label, kind: 'select', options, ...extra });
const ref = (key, label, refType, extra = {}) => ({ key, label, kind: 'ref', refType, ...extra });
/** `refType: null` accepts an item of any type. */
const refList = (key, label, refType, extra = {}) => ({ key, label, kind: 'refs', refType, max: 50, ...extra });
const image = (key = 'image', label = 'Image') => ({ key, label, kind: 'asset', assetKind: 'image' });
const related = () => refList('related', 'Related content', null);

const article = () => [
  long('summary', 'Summary', { required: true, max: 500 }),
  rich('body', 'Body', { required: true }),
  image(),
  whole('publishedDaysAgo', 'Published (days before setup)', 0, 730, { required: true, initial: 7 }),
  ref('author', 'Author', 'member'),
  related(),
];

const type = (key, label, plural, module, feature, fields, extra = {}) => ({
  key, label, plural, module, feature, fields, ...extra,
});

export const CONTENT_TYPES = [
  type('membership_type', 'Membership type', 'Membership types', 'membership_crm', 'membership', [
    long('description', 'Description', { required: true }),
    choice('appliesTo', 'Applies to', [['individual', 'Individuals'], ['organisation', 'Organisations']], { required: true, initial: 'individual' }),
    money('annualFee', 'Annual fee (GBP)'),
    refList('benefits', 'Benefits', 'membership_benefit'),
  ]),
  type('membership_benefit', 'Membership benefit', 'Membership benefits', 'membership_crm', 'membership', [
    long('description', 'Description', { required: true }),
  ]),
  type('organisation', 'Organisation', 'Organisations', 'membership_crm', 'foundation', [
    long('description', 'Description'),
    text('town', 'Town or city'),
    image('logo', 'Logo'),
    ref('membershipType', 'Membership type', 'membership_type'),
  ]),
  type('member', 'Member', 'Members', 'membership_crm', 'foundation', [
    text('firstName', 'First name', { required: true, max: 80 }),
    text('lastName', 'Last name', { required: true, max: 80 }),
    text('jobTitle', 'Job title'),
    long('biography', 'Biography'),
    image('photo', 'Photograph'),
    ref('organisation', 'Organisation', 'organisation'),
    ref('membershipType', 'Membership type', 'membership_type', { required: true }),
  ], { titleFrom: ['firstName', 'lastName'] }),
  type('web_page', 'Website page', 'Website pages', 'website_cms', 'website-builder', [
    choice('pageType', 'Page type', [['home', 'Home'], ['about', 'About us'], ['membership', 'Membership'], ['faq', 'Questions and answers'], ['contact', 'Contact'], ['general', 'General information']], { required: true, initial: 'general' }),
    text('slug', 'Web address', { required: true, max: 80, pattern: /^[a-z0-9]+(-[a-z0-9]+)*$/, patternMessage: 'may contain only lower-case letters, numbers and single hyphens' }),
    long('summary', 'Summary', { max: 500 }),
    rich('body', 'Page content', { required: true }),
    image(),
    related(),
  ]),
  type('news', 'News item', 'News', 'website_cms', 'news-resources-blogs', article()),
  type('article', 'Article', 'Articles', 'website_cms', 'news-resources-blogs', article()),
  type('resource', 'Resource', 'Resources', 'website_cms', 'news-resources-blogs', [
    long('description', 'Description', { required: true }),
    choice('resourceType', 'Resource type', [['document', 'Downloadable document'], ['external_link', 'Web link']], { required: true, initial: 'document' }),
    { key: 'document', label: 'Document', kind: 'asset', assetKind: 'document', requiredWhen: ['resourceType', 'document'] },
    text('url', 'Link address', { max: 500, requiredWhen: ['resourceType', 'external_link'], pattern: /^https:\/\/\S+$/, patternMessage: 'must start with https://' }),
    image(),
    related(),
  ]),
  type('event', 'Event', 'Events', 'events', 'standard-events', [
    long('summary', 'Summary', { required: true, max: 500 }),
    rich('description', 'Description'),
    choice('eventKind', 'Kind of event', [['webinar', 'Webinar'], ['workshop', 'Training workshop'], ['networking', 'Networking event'], ['conference', 'Conference']], { required: true, initial: 'webinar' }),
    choice('format', 'Format', [['online', 'Online'], ['in_person', 'In person']], { required: true, initial: 'online' }),
    text('location', 'Location', { requiredWhen: ['format', 'in_person'] }),
    whole('startsInDays', 'Starts (days after setup; negative is in the past)', -365, 730, { required: true, initial: 30 }),
    text('startTime', 'Start time (24-hour)', { required: true, initial: '10:00', max: 5, pattern: /^([01]\d|2[0-3]):[0-5]\d$/, patternMessage: 'must look like 14:30' }),
    whole('durationMinutes', 'Length (minutes)', 1, 20160, { required: true, initial: 60 }),
    money('price', 'Ticket price (GBP)'),
    image(),
    related(),
  ]),
];

const byKey = new Map(CONTENT_TYPES.map((t) => [t.key, t]));
export const contentType = (key) => byKey.get(key) || null;

/** The content types an item of this type may refer to. */
export const typeDependencies = (key) => [...new Set((contentType(key)?.fields || [])
  .filter((f) => (f.kind === 'ref' || f.kind === 'refs') && f.refType)
  .map((f) => f.refType))];

export const LIBRARY_KEY = /^[a-z0-9_-]{3,80}$/;
export const ITEM_STATUSES = ['active', 'inactive'];
export const MIN_LEVELS = PACKAGE_LEVELS;
export const levelName = (key) => PACKAGE_LEVELS.find((l) => l.key === key)?.name || key;

const isRequired = (field, content) => Boolean(field.required
  || (field.requiredWhen && content[field.requiredWhen[0]] === field.requiredWhen[1]));
const isEmpty = (value) => value === undefined || value === null || value === ''
  || (Array.isArray(value) && value.length === 0);
const ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Starting values for a new item. */
export const blankContent = (key) => Object.fromEntries((contentType(key)?.fields || [])
  .filter((f) => f.initial !== undefined).map((f) => [f.key, f.initial]));

function readField(field, raw) {
  if (isEmpty(raw)) return {};
  if (field.kind === 'number') {
    const value = typeof raw === 'string' ? Number(raw.trim() || NaN) : raw;
    if (!Number.isFinite(value) || (field.integer && !Number.isInteger(value)) || value < field.min || value > field.max) {
      return { error: `must be a ${field.integer ? 'whole number' : 'number'} from ${field.min} to ${field.max}` };
    }
    return { value };
  }
  if (field.kind === 'refs') {
    if (!Array.isArray(raw) || !raw.every((v) => typeof v === 'string' && LIBRARY_KEY.test(v))) return { error: 'is not a list of library items' };
    const value = [...new Set(raw)];
    return value.length > field.max ? { error: `may list at most ${field.max} items` } : { value };
  }
  if (typeof raw !== 'string') return { error: 'is not text' };
  if (field.kind === 'ref') return LIBRARY_KEY.test(raw) ? { value: raw } : { error: 'is not a library item' };
  if (field.kind === 'asset') return ASSET_ID.test(raw) ? { value: raw } : { error: 'is not an uploaded file' };
  if (field.kind === 'select') return field.options.some(([v]) => v === raw) ? { value: raw } : { error: 'is not one of the choices' };
  const value = raw.trim();
  if (!value || (field.kind === 'richtext' && !value.replace(/<[^>]*>|&nbsp;/g, '').trim())) return {};
  if (value.length > field.max) return { error: `must be ${field.max} characters or fewer` };
  if (field.pattern && !field.pattern.test(value)) return { error: field.patternMessage };
  return { value };
}

/**
 * Cleaned item ready to store, or `error`. Fields the type does not define are
 * dropped. Required links are not enforced here, so items can be written in any
 * order; the preflight check reports them.
 */
export function readItem(input) {
  const definition = contentType(input?.type);
  if (!definition) return { error: 'Choose a content type' };
  const raw = input.content && typeof input.content === 'object' && !Array.isArray(input.content) ? input.content : {};
  const content = {};
  for (const field of definition.fields) {
    const { value, error } = readField(field, raw[field.key]);
    if (error) return { error: `${field.label} ${error}` };
    if (value !== undefined) content[field.key] = value;
  }
  const missing = definition.fields.find((f) => f.kind !== 'ref' && f.kind !== 'refs'
    && isRequired(f, content) && content[f.key] === undefined);
  if (missing) return { error: `${missing.label} is required` };

  const title = definition.titleFrom
    ? definition.titleFrom.map((key) => content[key]).join(' ')
    : String(input.title || '').trim();
  if (!title) return { error: 'Title is required' };
  if (title.length > 200) return { error: 'Title must be 200 characters or fewer' };
  const status = input.status ?? 'inactive';
  if (!ITEM_STATUSES.includes(status)) return { error: 'Choose active or inactive' };
  const minLevel = input.minLevel || null;
  if (minLevel && !PACKAGE_LEVELS.some((l) => l.key === minLevel)) return { error: 'Choose a package level' };
  return { item: { type: definition.key, title, content, refs: itemRefs(definition.key, content), status, min_level: minLevel } };
}

/** `[{ field, key }]` for every library item this one points at. */
export function itemRefs(typeKey, content) {
  return (contentType(typeKey)?.fields || []).flatMap((field) => {
    if (field.kind !== 'ref' && field.kind !== 'refs') return [];
    return [content?.[field.key]].flat().filter(Boolean).map((key) => ({ field: field.key, key }));
  });
}

export const itemAssetIds = (typeKey, content) => (contentType(typeKey)?.fields || [])
  .filter((f) => f.kind === 'asset').map((f) => content?.[f.key]).filter(Boolean);

// Plan codes are stable identifiers; see the packages migration.
const PLAN_LEVEL = { free: 'core', starter: 'core', growth: 'growth', enterprise: 'pro', unlimited: 'pro' };
const rank = (level) => PACKAGE_LEVELS.findIndex((l) => l.key === level);
const planRank = (plan) => rank(PLAN_LEVEL[plan.code] || (plan.is_full_access ? 'pro' : 'core'));

/**
 * Why an item cannot go to a workspace on `plan` (a `plan` row), or null. What
 * the plan includes comes from the package configuration, never from here.
 */
export function planBlock(item, plan, override = null) {
  const definition = contentType(item.type);
  if (!definition) return 'Unknown content type';
  if (!computeEffectiveAccess(plan, override).features.includes(definition.feature)) {
    return `${featureName(definition.feature)} is not in the ${plan.name} package`;
  }
  if (item.min_level && rank(item.min_level) > planRank(plan)) return `Set to ${levelName(item.min_level)} and above`;
  return null;
}

/**
 * Unresolved references in one industry's items. With `plan`, also links that
 * would break because the target is not available on that plan. Inactive items
 * only report links that are broken whatever is switched on.
 */
export function preflight(items, { assetIds, plan = null } = {}) {
  const lookup = new Map(items.map((i) => [i.library_key, i]));
  const assets = new Set(assetIds || []);
  const issues = [];
  for (const item of items) {
    const definition = contentType(item.type);
    const add = (field, message) => issues.push({
      itemId: item.id, title: item.title, type: item.type, status: item.status, field: field?.label || null, message,
    });
    if (!definition) { add(null, 'Unknown content type'); continue; }
    const live = item.status === 'active' && (!plan || !planBlock(item, plan));
    for (const field of definition.fields) {
      const value = item.content?.[field.key];
      if (field.kind === 'asset') {
        if (value && !assets.has(value)) add(field, 'The uploaded file is missing');
        else if (!value && isRequired(field, item.content || {})) add(field, 'A file is required');
        continue;
      }
      if (field.kind !== 'ref' && field.kind !== 'refs') continue;
      if (isEmpty(value)) {
        if (field.required) add(field, 'Nothing is linked, and this link is required');
        continue;
      }
      for (const key of [value].flat()) {
        const target = lookup.get(key);
        if (!target) add(field, 'Links to an item that no longer exists');
        else if (field.refType && target.type !== field.refType) add(field, `“${target.title}” is the wrong kind of item`);
        else if (live && target.status !== 'active') add(field, `“${target.title}” is inactive`);
        else if (live && plan && planBlock(target, plan)) add(field, `“${target.title}” is not available: ${planBlock(target, plan)}`);
      }
    }
  }
  return issues;
}

/** What authors may write into any text; filled in for each workspace. */
export const PLACEHOLDERS_HELP = 'Text can use {{organisation_name}}, {{industry}}, {{website}}, {{year}} (or {{year+1}}), '
  + '{{member}}, {{members}}, {{Member}}, {{Members}} and {{date}} (or {{date+30}}, {{date-7}}). '
  + 'The story profile’s organisation name is replaced with the workspace’s own name.';

/** A stored industry code. Saved on workspaces, so it never changes afterwards. */
export const industryCode = (name) => String(name || '').normalize('NFKD').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50);
