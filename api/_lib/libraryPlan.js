/**
 * What one workspace receives from an industry's library, decided once: which
 * items are eligible, the wording filled in for that workspace, and the records
 * to create in dependency order. Pure: it reads and writes nothing.
 */
import { createHash } from 'node:crypto';
import { addDays, format, parseISO } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { enGB } from 'date-fns/locale';
import { CATEGORY_USE, acceptsType, contentType, planBlock, textLines, withOrganisationLogo } from '../../shared/industryContent.js';
import { computeEffectiveAccess } from '../../shared/packageAccess.js';
import { buildNeutralFlowDesign } from './canvasLayoutEngine.js';
import { MODULE_TABLES, moduleBuilders } from './libraryPlanModules.js';
import { MODULE_ORDER, addModuleRows } from './libraryModulePlan.js';
import { sampleAddress } from './sampleGuard.js';
import { addDemoConference } from './libraryDemoConference.js';

export const DEFAULT_TIMEZONE = 'Europe/London';
export const FILE_BUCKET = 'public-assets';

const BENEFITS_NEED_PAGES = 'Benefits are shown on a website page, and the website builder is not in this package';

const hex = (value) => createHash('sha256').update(value).digest('hex');
/** The same workspace and source always give the same id, so a retry cannot duplicate. */
export function stableId(tenantId, ...parts) {
  const h = hex([tenantId, ...parts].join(':'));
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const number = (value) => parseInt(hex(value).slice(0, 8), 16);

const slugify = (value) => String(value || '').normalize('NFKD').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'sample';

const escapeHtml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function validTimezone(value) {
  try {
    if (value) new Intl.DateTimeFormat('en', { timeZone: value }).format();
    return value || DEFAULT_TIMEZONE;
  } catch { return DEFAULT_TIMEZONE; }
}

const labelOf = (type) => contentType(type)?.label || type;
const isRequired = (field, content) => Boolean(field.required
  || (field.requiredWhen && content?.[field.requiredWhen[0]] === field.requiredWhen[1]));
const isLink = (field) => field.kind === 'ref' || field.kind === 'refs';

/**
 * Which of an industry's items a workspace on `plan` (with its own `override`)
 * may receive. Every other item is listed with the reason.
 */
export function selectItems(items, { plan, override = null, assetIds, unavailable = [] }) {
  const assets = new Set(assetIds);
  const access = computeEffectiveAccess(plan, override);
  const eligible = new Map();
  const skipped = [];
  const skip = (item, reason, dependency = false) => {
    eligible.delete(item.library_key);
    skipped.push({ type: item.type, title: item.title, reason, ...(dependency ? { dependency: true } : {}) });
  };
  const ordered = [...items].sort((a, b) => a.library_key.localeCompare(b.library_key));
  for (const item of ordered) {
    const definition = contentType(item.type);
    if (!definition) { skip(item, 'Unknown content type'); continue; }
    if (item.status !== 'active') { skip(item, 'Not active'); continue; }
    if (unavailable.includes(item.type)) { skip(item, 'Needs a database update that is not installed yet'); continue; }
    const blocked = planBlock(item, plan, override);
    if (blocked) { skip(item, blocked); continue; }
    if (item.type === 'membership_benefit' && !access.features.includes('website-builder')) { skip(item, BENEFITS_NEED_PAGES); continue; }
    const missing = definition.fields.find((f) => f.kind === 'asset' && isRequired(f, item.content) && !assets.has(item.content?.[f.key]));
    if (missing) { skip(item, `${missing.label}: the file is missing`, true); continue; }
    eligible.set(item.library_key, item);
  }

  const all = new Map(items.map((item) => [item.library_key, item]));
  const usable = (field, key) => eligible.has(key) && acceptsType(field, eligible.get(key).type);
  const explain = (field, key) => (all.has(key)
    ? `Needs “${all.get(key).title}”, which is not available`
    : `${field.label}: ${key ? 'the linked item no longer exists' : 'nothing is linked'}`);
  // Repeat until stable: removing one item can leave another without what it needs.
  for (let changed = true; changed;) {
    changed = false;
    for (const item of [...eligible.values()]) {
      for (const field of contentType(item.type).fields.filter((f) => isLink(f) && f.required)) {
        const keys = [item.content?.[field.key]].flat().filter(Boolean);
        if (keys.some((key) => usable(field, key))) continue;
        skip(item, explain(field, keys[0]), true);
        changed = true;
        break;
      }
      // A quiz with no questions cannot be taken.
      if (eligible.has(item.library_key) && item.type === 'assessment' && ![...eligible.values()]
        .some((other) => other.type === 'assessment_question' && other.content?.assessment === item.library_key)) {
        skip(item, 'It has no questions', true);
        changed = true;
      }
    }
  }

  const droppedLinks = [];
  for (const item of eligible.values()) {
    for (const field of contentType(item.type).fields) {
      if (field.kind === 'asset' && item.content?.[field.key] && !assets.has(item.content[field.key])) {
        droppedLinks.push({ type: item.type, title: item.title, reason: `${field.label}: the file is missing` });
      }
      if (!isLink(field) || field.key === 'related') continue;
      for (const key of [item.content?.[field.key]].flat().filter(Boolean)) {
        if (!usable(field, key)) droppedLinks.push({ type: item.type, title: item.title, reason: explain(field, key) });
      }
    }
  }
  return { eligible, skipped, droppedLinks, features: access.features };
}

/** Fill placeholders and swap the story's organisation name for the workspace's. */
export function personalise(text, context, { html = false, keepUnknown = false } = {}) {
  if (typeof text !== 'string' || !text) return text;
  const safe = html ? escapeHtml : (value) => String(value);
  const today = parseISO(formatInTimeZone(context.now, context.timezone, 'yyyy-MM-dd'));
  const capital = (value) => value.charAt(0).toUpperCase() + value.slice(1);
  const words = {
    organisation_name: context.organisationName,
    organization_name: context.organisationName,
    industry: context.industryName,
    website: context.website,
    member: context.memberSingular.toLowerCase(),
    members: context.memberPlural.toLowerCase(),
    Member: capital(context.memberSingular),
    Members: capital(context.memberPlural),
  };
  let out = text;
  if (context.storyName?.trim()) {
    const story = context.storyName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${html ? escapeHtml(story) : story}(?![\\p{L}\\p{N}])`, 'giu'), () => safe(context.organisationName));
  }
  return out.replace(/\{\{\s*([A-Za-z_]+)\s*(?:([+-])\s*(\d{1,4}))?\s*\}\}/g, (whole, name, sign, amount) => {
    const offset = amount ? Number(amount) * (sign === '-' ? -1 : 1) : 0;
    if (name === 'year') return String(today.getFullYear() + offset);
    if (name === 'date') return format(addDays(today, offset), 'd MMMM yyyy', { locale: enGB });
    const word = Object.hasOwn(words, name) ? words[name] : words[name.toLowerCase()];
    // Email fields keep the merge fields filled in when a message is sent.
    return word === undefined ? (keepUnknown ? whole : '') : safe(word);
  });
}

function personaliseContent(item, context) {
  const content = {};
  for (const field of contentType(item.type).fields) {
    if (field.libraryOnly) continue;
    const value = item.content?.[field.key];
    content[field.key] = ['text', 'textarea', 'richtext'].includes(field.kind) && !['slug', 'url'].includes(field.key)
      ? personalise(value, context, { html: field.kind === 'richtext', keepUnknown: field.mergeFields }) : value;
  }
  const title = contentType(item.type).titleFrom
    ? contentType(item.type).titleFrom.map((key) => content[key]).join(' ')
    : personalise(item.title, context);
  return { key: item.library_key, type: item.type, title: title.slice(0, 200), content };
}

const unique = (taken, value, suffix = (n) => `-${n}`) => {
  let next = value;
  for (let n = 2; taken.has(next.toLowerCase()); n += 1) next = `${value}${suffix(n)}`;
  taken.add(next.toLowerCase());
  return next;
};

function pageDesign({ headline, subheadline, image, body }) {
  return buildNeutralFlowDesign({
    hero: { headline, subheadline: subheadline || '', bgImageUrl: image || '' },
    intro: { html: body, h: 240 },
    sections: [],
  });
}

const SUGGESTION_SOURCES = { news: 'news_post', article: 'blog_post', resource: 'resource', event: 'event', conference: 'complex_event' };

/**
 * The question cards, pointing at this workspace's own copies of the content.
 * A question none of whose content is being created is left out.
 */
function askSuggestions({ of, rows, id, tenantId }) {
  const created = new Set(rows.map((operation) => `${operation.table}:${operation.row.id}`));
  const wanted = of('ask_suggestion');
  if (!wanted.length) return [];
  const byKey = new Map(Object.keys(SUGGESTION_SOURCES).flatMap((type) => of(type).map((item) => [item.key, type])));
  const items = wanted.flatMap((item) => {
    const sources = [item.content.sources || []].flat().flatMap((key) => {
      const table = SUGGESTION_SOURCES[byKey.get(key)];
      const recordId = table && id(table, key);
      return recordId && created.has(`${table}:${recordId}`) ? [{ type: table, id: recordId }] : [];
    });
    return sources.length ? [{
      id: stableId(tenantId, 'ask_suggestion', item.key), question: item.title,
      topic: item.content.topic || '', icon: item.content.icon || '', order: Number(item.content.order) || 1, sources,
    }] : [];
  });
  return items.length ? [{ kind: 'suggestions', items }] : [];
}

/**
 * The records and files to create, in order.
 *
 * @param context  { organisationName, industryName, storyName, website, timezone,
 *                   memberSingular, memberPlural, now (Date) }
 * @param assets   library file rows ({ id, storage_path, content_type })
 * @param publicUrl (path) => the address a copied file will have
 */
export function buildOperations(selection, {
  tenantId, roleId, context, assets, publicUrl, takenSlugs = [], takenGroupNames = [], takenCategoryNames = [], maxMemberGroups = null,
  adminId = null, stages = [], demoOwner = null,
}) {
  const chosen = [...selection.eligible.values()];
  const items = chosen.map((item) => personaliseContent(withOrganisationLogo(item, chosen), context));
  const of = (type) => items.filter((item) => item.type === type);
  const has = (type, key) => Boolean(key) && selection.eligible.get(key)?.type === type;
  const id = (table, ...parts) => stableId(tenantId, table, ...parts);
  const { now, timezone } = context;
  const today = parseISO(formatInTimeZone(now, timezone, 'yyyy-MM-dd'));
  const at = (days, time) => fromZonedTime(`${format(addDays(today, days), 'yyyy-MM-dd')}T${time}:00`, timezone);

  const files = new Map();
  const library = new Map(assets.map((asset) => [asset.id, asset]));
  /** The workspace's own address for a library file, queueing the copy once. */
  const copy = (assetId) => {
    const asset = library.get(assetId);
    if (!asset) return null;
    if (!files.has(assetId)) {
      const extension = asset.storage_path.split('.').pop();
      const path = `${tenantId}/sample-content/${hex(`${tenantId}:${assetId}`).slice(0, 24)}.${extension}`;
      files.set(assetId, { kind: 'asset', path, source: asset.storage_path, contentType: asset.content_type, url: publicUrl(path) });
    }
    return files.get(assetId);
  };
  const urlOf = (assetId) => copy(assetId)?.url ?? null;

  const rows = [];
  const add = (table, row, { label, requires, owner } = {}) => {
    rows.push({ kind: 'row', table, row: { ...row }, label, ...(requires ? { requires } : {}), ...(owner ? { owner } : {}) });
    return row;
  };
  const notes = [];
  const note = (type, title, reason) => notes.push({ type, title, reason });

  // Membership types: a profile field to hold the choice, then one fee structure each.
  const typeNames = new Set();
  const types = of('membership_type').map((item) => ({
    item, scope: item.content.appliesTo === 'organisation' ? 'organization' : 'member',
    name: unique(typeNames, item.title, (n) => ` (${n})`),
  }));
  const fields = {};
  for (const [scope, name, label] of [['member', 'sample_membership_type', 'Membership type'], ['organization', 'sample_organisation_membership_type', 'Organisation membership type']]) {
    const own = types.filter((type) => type.scope === scope);
    if (!own.length) continue;
    fields[scope] = add('preference_field', {
      id: id('preference_field', scope), tenant_id: tenantId, name, label, field_type: 'dropdown', entity_scope: scope,
      options: own.map((type) => ({ value: type.name, label: type.name })), is_active: true, display_order: 100,
    }, { label });
  }
  for (const type of types) {
    add('membership_tier_config', {
      id: id('membership_tier_config', type.item.key), tenant_id: tenantId, name: type.name,
      field_source: 'custom', structure_field_id: fields[type.scope].id, structure_match_value: type.name,
      structure_scope_type: type.scope, pricing_model: 'flat', flat_cost: Number(type.item.content.annualFee) || 0,
      currency: 'GBP', billing_period: 'annual', membership_start_month: 1, membership_start_day: 1,
      start_mode: 'immediate', effective_from: `${today.getFullYear() - 1}-01-01`, is_active: true,
      online_card_payment: false, auto_approve_fees: false,
    }, { label: type.name });
  }
  const typeByKey = new Map(types.map((type) => [type.item.key, type]));

  const organisationIds = new Map();
  const organisationNames = new Set([context.organisationName.toLowerCase()]);
  const organisationTypes = new Map();
  for (const item of of('organisation')) {
    const recordId = id('organization', item.key);
    organisationIds.set(item.key, recordId);
    if (typeByKey.get(item.content.membershipType)?.scope === 'organization') organisationTypes.set(recordId, typeByKey.get(item.content.membershipType));
    add('organization', {
      id: recordId, tenant_id: tenantId, name: unique(organisationNames, item.title, (n) => ` ${n}`),
      status: 'active', is_primary: false, is_sample: true,
      description: item.content.description || null, address: item.content.town || null,
      logo_url: urlOf(item.content.logo),
    }, { label: item.title });
  }

  const members = new Map();
  const addresses = new Map();
  const values = [];
  of('member').forEach((item) => {
    const { content } = item;
    const type = typeByKey.get(content.membershipType);
    const organizationId = has('organisation', content.organisation) ? organisationIds.get(content.organisation) : null;
    // Namesakes are numbered: addresses are unique within a workspace.
    const name = `${slugify(content.firstName)}.${slugify(content.lastName)}`;
    addresses.set(name, (addresses.get(name) || 0) + 1);
    const member = add('member', {
      id: id('member', item.key), tenant_id: tenantId, organization_id: organizationId,
      first_name: content.firstName, last_name: content.lastName,
      email: sampleAddress(addresses.get(name) > 1 ? `${name}${addresses.get(name)}` : name),
      job_title: content.jobTitle || null, biography: content.biography || null,
      profile_photo_url: urlOf(content.photo), role_id: roleId || null, status: 'active', is_sample: true,
      created_on: at(-(30 + (number(item.key) % 700)), '09:00').toISOString(),
    }, { label: item.title });
    members.set(item.key, member);
    if (type?.scope === 'member') values.push(['member', member.id, fields.member.id, type.name]);
    // An organisation's type through one of its people, when it names none itself.
    if (type?.scope === 'organization' && organizationId && !organisationTypes.has(organizationId)) organisationTypes.set(organizationId, type);
  });
  for (const [organizationId, type] of organisationTypes) values.push(['organization', organizationId, fields.organization.id, type.name]);
  // Values follow their owners.
  for (const [scope, ownerId, fieldId, value] of values.sort((a, b) => a[0].localeCompare(b[0]))) {
    const table = `${scope}_preference_value`;
    add(table, { id: id(table, ownerId), [`${scope}_id`]: ownerId, field_id: fieldId, value }, { label: value });
  }

  const categoryNames = new Set(takenCategoryNames.map((name) => String(name).toLowerCase()));
  const choiceNames = new Set();
  const categories = of('resource_category').map((item, index) => {
    const name = unique(categoryNames, item.title, (n) => ` (${n})`);
    // Content is filed by these names alone, so each may appear only once.
    const options = textLines(item.content.subcategories)
      .filter((option) => !choiceNames.has(option.toLowerCase()) && choiceNames.add(option.toLowerCase()));
    const applies = Object.values(CATEGORY_USE).filter((use) => ['all', use].includes(item.content.appliesTo));
    add('resource_category', {
      id: id('resource_category', item.key), tenant_id: tenantId, name, description: item.content.description || null,
      subcategories: options, display_order: index, is_active: true,
      applies_to_content_types: applies.map((use) => use.charAt(0).toUpperCase() + use.slice(1)),
    }, { label: item.title });
    return { name, options, applies };
  });
  const words = (text) => new Set(String(text || '').toLowerCase().match(/\p{L}{4,}/gu) || []);
  /** What was chosen for an item, else the closest choice from each category that fits it. */
  const filedUnder = (item) => {
    const own = categories.filter((category) => category.options.length && category.applies.includes(CATEGORY_USE[item.type]));
    const wanted = new Set(textLines(item.content.subcategories).map((line) => line.toLowerCase()));
    const chosen = own.flatMap((category) => category.options.filter((option) => wanted.has(option.toLowerCase())));
    if (chosen.length) return { subcategories: chosen };
    if (!own.length) return {};
    const text = words(`${item.title} ${item.content.summary || item.content.description || ''}`);
    return {
      subcategories: own.map(({ name, options }) => {
        const scores = options.map((option) => [...words(option)].filter((word) => text.has(word)).length);
        const best = Math.max(...scores);
        return options[best ? scores.indexOf(best) : number(`${item.key}:${name}`) % options.length];
      }),
    };
  };

  const authorOf = (content) => (has('member', content.author) ? members.get(content.author) : null);
  for (const item of of('resource')) {
    const { content } = item;
    const document = content.resourceType === 'document' ? copy(content.document) : null;
    add('resource', {
      id: id('resource', item.key), tenant_id: tenantId, title: item.title, description: content.description,
      resource_type: document ? 'download' : 'external_link', target_url: document ? document.url : content.url,
      image_url: urlOf(content.image), status: 'active', is_public: false, open_in_new_tab: true, is_sample: true,
      release_date: at(-14, '09:00').toISOString(), author_name: context.organisationName,
      ...filedUnder(item),
    }, { label: item.title, requires: document?.path });
  }
  for (const [type, table] of [['news', 'news_post'], ['article', 'blog_post']]) {
    const slugs = new Set();
    for (const item of of(type)) {
      const { content } = item;
      const author = authorOf(content);
      add(table, {
        id: id(table, item.key), tenant_id: tenantId, title: item.title, slug: unique(slugs, slugify(item.title)),
        summary: content.summary, content: content.body, feature_image_url: urlOf(content.image),
        status: 'published', published_date: at(-Number(content.publishedDaysAgo ?? 7), '09:00').toISOString(),
        author_id: author?.id || null, ...filedUnder(item),
        ...(table === 'news_post'
          ? { author_name: author ? `${author.first_name} ${author.last_name}` : context.organisationName }
          : { is_sample: true }),
      }, { label: item.title });
    }
  }

  const pageSlugs = new Set(takenSlugs.map((slug) => String(slug).toLowerCase()));
  // Website pages start as drafts: sample wording never goes live unreviewed.
  const page = (key, title, slug, design, description) => add('i_edit_page', {
    id: id('i_edit_page', key), tenant_id: tenantId, title, slug: unique(pageSlugs, slug),
    description: description || null, status: 'draft', layout_type: 'public', builder_type: 'canvas', canvas_design: design,
  }, { label: title });
  for (const item of of('web_page')) {
    const { content } = item;
    page(item.key, item.title, content.slug,
      pageDesign({ headline: item.title, subheadline: content.summary, image: urlOf(content.image), body: content.body }),
      content.summary);
  }
  const benefits = of('membership_benefit');
  if (benefits.length) {
    const listed = new Set();
    const bullet = (benefit) => `<li><strong>${escapeHtml(benefit.title)}</strong>: ${escapeHtml(benefit.content.description)}</li>`;
    const sections = types.map((type) => {
      const own = [type.item.content.benefits || []].flat()
        .map((key) => benefits.find((benefit) => benefit.key === key)).filter(Boolean);
      own.forEach((benefit) => listed.add(benefit.key));
      const fee = Number(type.item.content.annualFee);
      return `<h2>${escapeHtml(type.name)}</h2>${fee ? `<p>£${fee.toLocaleString('en-GB')} a year</p>` : ''}`
        + `<p>${escapeHtml(type.item.content.description)}</p>${own.length ? `<ul>${own.map(bullet).join('')}</ul>` : ''}`;
    });
    const rest = benefits.filter((benefit) => !listed.has(benefit.key));
    if (rest.length) sections.push(`<h2>${types.length ? 'More benefits' : 'What is included'}</h2><ul>${rest.map(bullet).join('')}</ul>`);
    page('benefits', 'Membership benefits', 'membership-benefits',
      pageDesign({ headline: 'Membership benefits', subheadline: context.organisationName, body: sections.join('') }),
      'What membership includes');
  }

  const modules = moduleBuilders({
    tenantId, id, add, of, has, urlOf, at, now, timezone, number, hex, slugify, unique, escapeHtml,
    members, organisationIds, note, takenGroupNames, maxMemberGroups,
  });
  modules.people();

  const bookings = [];
  const eventSlugs = new Set();
  for (const item of of('event')) {
    const { content } = item;
    const start = at(Number(content.startsInDays), content.startTime);
    const end = new Date(start.getTime() + Number(content.durationMinutes) * 60000);
    const online = content.format === 'online';
    const eventId = id('event', item.key);
    add('event', {
      id: eventId, tenant_id: tenantId, title: item.title,
      slug: `${unique(eventSlugs, slugify(item.title))}-${eventId.slice(0, 6)}`,
      summary: content.summary, description: content.description || `<p>${escapeHtml(content.summary)}</p>`,
      event_type: contentType('event').fields.find((f) => f.key === 'eventKind').options.find(([v]) => v === content.eventKind)?.[1] || null,
      start_date: start.toISOString(), end_date: end.toISOString(), timezone,
      location: online ? 'Online' : content.location, is_online: online,
      ticket_price: Number(content.price) || 0, is_unlimited_registration: true,
      image_url: urlOf(content.image), status: 'published', is_sample: true,
      speaker_ids: modules.speakerIds(content),
    }, { label: item.title });

    // Simulated registrations, and attendance for events already held.
    modules.attendeesOf(item, end < now).forEach(({ key, member, attended }) => {
      bookings.push({
        label: `${member.first_name} ${member.last_name}: ${item.title}`,
        row: {
          id: id('booking', item.key, key), tenant_id: tenantId, event_id: eventId, member_id: member.id,
          organization_id: member.organization_id, event_name: item.title,
          attendee_email: member.email, attendee_first_name: member.first_name, attendee_last_name: member.last_name,
          attendee_job_title: member.job_title, ticket_price: 0, total_cost: 0, payment_method: 'free',
          status: 'confirmed', checked_in_at: attended ? start.toISOString() : null,
          ...modules.bookingDetails(item, key, start),
        },
      });
    });
  }
  bookings.forEach(({ row, label }) => add('booking', row, { label }));
  modules.conferences();
  modules.learning();
  modules.community();

  const unbuilt = new Set();
  const skip = (item, reason) => { unbuilt.add(item.key); note(item.type, item.title, reason); };
  const groupNames = new Set([...takenGroupNames, ...rows.filter((op) => op.table === 'member_group').map((op) => op.row.name)]
    .map((name) => String(name).toLowerCase()));
  addModuleRows({
    groupName: (name) => unique(groupNames, name, (n) => ` (${n})`),
    tenantId, context, of, has, id, add, at, today, urlOf, hex, slugify, members, organisationIds, adminId, stages, skip,
  });

  if (demoOwner) {
    addDemoConference({
      rows, tenantId, id, add, now, timezone, takenGroupNames, owner: demoOwner, samples: [...members.values()],
    });
  }

  const suggestions = askSuggestions({ of, rows, id, tenantId });

  const ORDER = ['preference_field', 'membership_tier_config', 'organization', 'member', 'organization_preference_value',
    'member_preference_value', 'resource_category', 'resource', 'news_post', 'blog_post', 'i_edit_page', ...MODULE_TABLES, ...MODULE_ORDER];
  rows.sort((a, b) => ORDER.indexOf(a.table) - ORDER.indexOf(b.table));

  const summary = {};
  for (const item of items) {
    if (!unbuilt.has(item.key)) summary[item.type] = (summary[item.type] || 0) + 1;
  }
  // Count what was created, including the simulated history.
  for (const [type, ...tables] of [['registration', 'booking', 'complex_event_booking'], ['course_record', 'lms_enrolment']]) {
    const total = rows.filter((operation) => tables.includes(operation.table)).length;
    if (total) summary[type] = total;
  }
  return { operations: [...files.values(), ...rows, ...suggestions], summary, notes };
}

export const typeLabel = labelOf;
