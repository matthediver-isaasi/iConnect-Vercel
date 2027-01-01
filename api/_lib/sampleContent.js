/**
 * Sample content: what was seeded, and removing it without harming real data.
 *
 * A sample record is kept when an administrator chose to keep it, when genuine
 * data refers to it, when it no longer matches what was seeded, or when any of
 * those cannot be established. Removal can be repeated safely.
 */
import { SETTINGS_KEY as SUGGESTIONS_KEY } from './memberAiSuggestions.js';
import { supabase } from './database.js';
import { getPersonaPack } from './personaSeedPacks.js';
import { ABSENT, SAMPLE_FLAG_TABLES, sampleAddress } from './sampleGuard.js';
import { forgetSample, readRegister } from './sampleRegister.js';
import { SAMPLE_PARTS, SAMPLE_REFERENCES } from './sampleReferences.js';
import { MODULE_SAMPLE_TYPES, SAMPLE_PART_TABLES, inspectParts } from './sampleModules.js';

export const SNAPSHOT_KEY = 'sample_snapshot';

/**
 * Removal rules per type. `order` puts children before parents (a kept member
 * keeps its sample organisation). A new sample type declares its rule here;
 * a registered record without one is kept and reported. Rows that are part of
 * one of these (`SAMPLE_PARTS`) are removed with it.
 */
export const SAMPLE_TYPES = {
  ...MODULE_SAMPLE_TYPES,
  event: {
    order: 10, ...SAMPLE_REFERENCES.event,
    listed: [['resource', 'linked_events']],
    // The fields an administrator edits. Counters and search columns are left out.
    editable: ['title', 'summary', 'description', 'start_date', 'end_date', 'location', 'image_url', 'status'],
  },
  booking: {
    order: 5, ...SAMPLE_REFERENCES.booking,
    editable: ['status', 'attendee_first_name', 'attendee_last_name', 'attendee_email', 'attendee_job_title', 'checked_in_at'],
  },
  news_post: {
    order: 22, ...SAMPLE_REFERENCES.news_post, indexed: 'news_post',
    editable: ['title', 'summary', 'content', 'feature_image_url', 'status'],
  },
  i_edit_page: {
    order: 25, ...SAMPLE_REFERENCES.i_edit_page,
    editable: ['title', 'slug', 'description', 'status', 'canvas_design'],
  },
  membership_tier_config: {
    order: 60, ...SAMPLE_REFERENCES.membership_tier_config,
    editable: ['name', 'flat_cost', 'currency', 'billing_period', 'is_active', 'structure_match_value'],
    // Genuine profiles can choose a type by name, which no column links to.
    usedBy: async (db, row, skip) => {
      if (!row.structure_field_id) return null;
      for (const source of ['member_preference_value', 'organization_preference_value']) {
        const values = await allRows(() => db.from(source).select('id')
          .eq('field_id', row.structure_field_id).eq('value', row.structure_match_value).order('id'));
        if (values.some((value) => !skip(source).includes(value.id))) return 'profile values';
      }
      return null;
    },
  },
  preference_field: {
    order: 70, ...SAMPLE_REFERENCES.preference_field,
    listed: [['form', 'fields']],
    editable: ['label', 'options', 'is_active'],
  },
  complex_event: {
    order: 11, ...SAMPLE_REFERENCES.complex_event,
    listed: [['resource', 'linked_events']],
    editable: ['title', 'summary', 'description', 'start_date', 'end_date', 'location', 'image_url', 'status'],
  },
  lms_course: {
    order: 12, ...SAMPLE_REFERENCES.lms_course,
    editable: ['title', 'description', 'status', 'category', 'cpd_points', 'banner_image_url'],
  },
  speaker: {
    order: 14, ...SAMPLE_REFERENCES.speaker,
    listed: [['event', 'speaker_ids'], ['complex_event_session', 'speaker_ids'], ['event_agenda_item', 'speaker_ids']],
    editable: ['full_name', 'email', 'job_title', 'organization', 'biography', 'profile_photo_url', 'member_id'],
  },
  event_sponsor: {
    order: 15, ...SAMPLE_REFERENCES.event_sponsor,
    editable: ['name', 'description', 'logo_url', 'website_url', 'organization_id'],
  },
  member_group: {
    order: 35, ...SAMPLE_REFERENCES.member_group,
    editable: ['name', 'description', 'about_the_group', 'header_image_url', 'roles', 'leadership_roles', 'is_public', 'allow_self_join'],
    // People who were in the group and left are part of its genuine history.
    usedBy: async (db, row, skip) => {
      // Memberships setup made and nobody has changed (the workspace owner's) are not history.
      const seeded = new Set(skip('member_group_assignment'));
      const history = await allRows(() => db.from('member_group_membership_history').select('id, member_id, assignment_id')
        .eq('group_id', row.id).order('id'));
      if (!history.length) return null;
      const samples = new Set((await allRows(() => db.from('member').select('id')
        .eq('tenant_id', row.tenant_id).eq('is_sample', true).order('id'))).map((member) => member.id));
      return history.some((entry) => !samples.has(entry.member_id) && !seeded.has(entry.assignment_id)) ? 'past group memberships' : null;
    },
  },
  blog_post: {
    order: 20, ...SAMPLE_REFERENCES.blog_post, indexed: 'blog_post',
    editable: ['title', 'summary', 'content', 'feature_image_url', 'status'],
  },
  resource: {
    order: 30, ...SAMPLE_REFERENCES.resource, indexed: 'resource',
    editable: ['title', 'description', 'resource_type', 'target_url', 'image_url', 'status'],
  },
  // Content is filed under a category by name, so no column links to it.
  resource_category: {
    order: 33, blocking: [['member_resource_category', 'resource_category_id']],
    editable: ['name', 'description', 'subcategories', 'applies_to_content_types', 'is_active', 'excluded_role_ids', 'subcategory_excluded_role_ids'],
    usedBy: async (db, row, skip, removing) => {
      const names = new Set(row.subcategories || []);
      for (const source of ['resource', 'blog_post', 'news_post']) {
        const rows = await allRows(() => db.from(source).select('id, subcategories').eq('tenant_id', row.tenant_id).order('id'));
        if (rows.some((item) => !removing.get(source)?.has(item.id) && item.subcategories?.some((name) => names.has(name)))) {
          return 'content filed under it';
        }
      }
      return null;
    },
  },
  member: {
    order: 40, ...SAMPLE_REFERENCES.member,
    listed: [['complex_event_ticket_class', 'selected_member_ids'], ['form_applicant_continuation', 'member_ids']],
    editable: ['first_name', 'last_name', 'email', 'organization_id', 'role_id', 'job_title', 'mobile', 'biography', 'profile_photo_url'],
  },
  organization: {
    order: 50, ...SAMPLE_REFERENCES.organization,
    editable: ['name', 'logo_url', 'description', 'website_url', 'phone', 'email', 'address', 'invoicing_email'],
  },
};

/** Where a file can be referred to. A seeded file is deleted only when none does. */
const FILE_REFERRERS = ['tenant', 'file_repository', 'event', 'event_email', 'event_sponsor', 'blog_post', 'news_post',
  'resource', 'organization', 'member', 'i_edit_page', 'i_edit_page_element', 'iedit_page', 'system_settings',
  'email_template', 'email_campaign', 'speaker', 'event_sponsor', 'complex_event', 'complex_event_session',
  'lms_course', 'lms_lesson_block', 'member_group', 'form', 'job_posting', 'fundraising_campaign', 'offline_award'];

const typesInOrder = () => Object.keys(SAMPLE_TYPES).sort((a, b) => SAMPLE_TYPES[a].order - SAMPLE_TYPES[b].order);
const normalise = (value) => (value === null || value === undefined ? '' : JSON.stringify(value));
const pick = (table, row) => Object.fromEntries(SAMPLE_TYPES[table].editable.map((field) => [field, row[field] ?? null]));
const nameOf = (row) => row.title || row.label || row.name || row.full_name || row.role_title || row.quote_number
  || `${row.first_name || ''} ${row.last_name || ''}`.trim() || row.email
  || (row.attendee_email && `${row.attendee_first_name || ''} ${row.attendee_last_name || ''}: ${row.event_name || 'registration'}`) || 'Sample record';
const words = (table) => table.replace(/^i_?edit_/, 'page_').replaceAll('_', ' ');

/** What to remember about a seeded row, to tell later whether it was edited. */
export function snapshotOf(table, row, owner = null) {
  if (SAMPLE_PARTS[table]) return { ...compared(table, row), ...(owner ? { owner } : {}) };
  const part = SAMPLE_PART_TABLES.get(table);
  if (part) return Object.fromEntries(part.editable.map((field) => [field, row[field] ?? null]));
  return SAMPLE_TYPES[table] ? pick(table, row) : null;
}
const compared = (table, row) => Object.fromEntries(SAMPLE_PARTS[table].compare.map((field) => [field, row[field] ?? null]));
const chunks = (list, size = 100) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Every page of a query; `build` returns a fresh builder. Absent schema is empty. */
async function allRows(build) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await build().range(offset, offset + 999);
    if (error) {
      if (ABSENT.has(error.code)) return rows;
      throw error;
    }
    rows.push(...(data || []));
    if ((data?.length || 0) < 1000) return rows;
  }
}

/** The tenant's sample rows of one table, from the flag or else the register. */
async function sampleRows(db, tenantId, table, registered = []) {
  if (SAMPLE_FLAG_TABLES.has(table)) {
    return allRows(() => db.from(table).select('*').eq('tenant_id', tenantId).eq('is_sample', true).order('id'));
  }
  const rows = [];
  for (let i = 0; i < registered.length; i += 100) {
    rows.push(...await allRows(() => db.from(table).select('*').eq('tenant_id', tenantId)
      .in('id', registered.slice(i, i + 100)).order('id')));
  }
  return rows;
}

/** Read the freshly seeded rows back, so database defaults are part of the record. */
export async function snapshotSamples(db, tenantId) {
  const snapshot = {};
  try {
    for (const table of typesInOrder()) {
      if (!SAMPLE_FLAG_TABLES.has(table)) continue;
      for (const row of await sampleRows(db, tenantId, table)) snapshot[row.id] = pick(table, row);
    }
  } catch (error) {
    console.warn('[sampleContent] could not record the seeded content:', error.message);
    return null;
  }
  return snapshot;
}

/** What the persona pack seeded, for samples created before snapshots existed. */
function packValues(table, row, pack) {
  if (table === 'organization') {
    return row.name === pack.organization?.name
      ? { name: row.name, logo_url: null, description: null, website_url: null, phone: null, address: null, invoicing_email: null }
      : null;
  }
  if (table === 'member') {
    const seeded = pack.members.find((m) => m.first_name === row.first_name && m.last_name === row.last_name
      && (row.email === sampleAddress(m.email_suffix)
        || (row.email?.startsWith(`${m.email_suffix}+`) && row.email.endsWith('@example.invalid'))));
    return seeded ? { job_title: null, mobile: null, biography: null } : null;
  }
  const list = { event: pack.events, blog_post: pack.blog_posts, resource: pack.resources }[table];
  const seeded = list?.find((item) => item.title === row.title);
  if (!seeded) return null;
  if (table === 'event') return { summary: seeded.summary, description: null, location: null, image_url: null, status: 'published' };
  if (table === 'blog_post') return { summary: seeded.summary, content: `<p>${seeded.summary}</p>`, feature_image_url: null, status: 'published' };
  return { description: seeded.description, target_url: 'https://example.com', resource_type: 'external_link', image_url: null };
}

const differs = (row, expected) => Object.entries(expected)
  .some(([field, value]) => normalise(row[field]) !== normalise(value));

function isEdited(table, row, expected) {
  if (!SAMPLE_TYPES[table].editable) return false;
  return !expected || differs(row, expected);
}

/** Run `work` over `items`, a few at a time. */
async function inParallel(items, work, size = 10) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await work(items[next++]);
  }));
}

/**
 * Ids among `ids` that a genuine row of `source` points at through `column`.
 * Every id is answered however many rows there are: each full page removes the
 * ids it proved, then the rest are asked again.
 */
async function referencedIn(db, tenantId, source, column, ids, removing, skip) {
  const found = new Set();
  const own = SAMPLE_TYPES[source] ? [...(removing.get(source) || [])] : skip(source);
  const authors = source === 'article_comment' && column === 'article_id' ? [...(removing.get('member') || [])] : [];
  const derived = source === 'member_group_assignment';
  const leaving = source === 'member_group_membership_history' ? removing.get('member_group') : null;
  // Long exclusion lists do not fit in a request address, and parts of sample
  // records have many rows: read the matches and leave those out here instead.
  if (leaving || SAMPLE_PARTS[source] || own.length > 100) {
    const excluded = new Set(own);
    const extra = leaving ? ', group_id' : derived ? ', assignment_source' : '';
    for (const chunk of chunks(ids)) {
      const rows = await allRows(() => db.from(source).select(`id, ${column}${extra}`).in(column, chunk).order('id'));
      for (const row of rows) {
        if (excluded.has(row.id) || leaving?.has(row.group_id)) continue;
        if (derived && row.assignment_source === 'automatic') continue;
        found.add(row[column]);
      }
    }
    return found;
  }
  // Tenant-less rows count too; some tables have no tenant column at all.
  let variants = derived ? [[true, true], [false, true], [true, false], [false, false]] : [[true, false], [false, false]];

  for (let i = 0; i < ids.length; i += 100) {
    let remaining = ids.slice(i, i + 100);
    while (remaining.length) {
      const [scoped, extra] = variants[0];
      let query = db.from(source).select(column).in(column, remaining);
      if (scoped) query = query.or(`tenant_id.eq.${tenantId},tenant_id.is.null`);
      if (extra) query = query.neq('assignment_source', 'automatic');
      if (own.length) query = query.not('id', 'in', `(${own.join(',')})`);
      if (authors.length) query = query.or(`author_member_id.is.null,author_member_id.not.in.(${authors.join(',')})`);
      const { data, error } = await query.limit(1000);
      if (error) {
        if (error.code === '42703' && variants.length > 1) { variants = variants.slice(1); continue; }
        if (ABSENT.has(error.code)) return found;
        if (error.code === '42501') return referencedByFunction(db, source, column, ids);
        throw error; // Unknown means keep: stop before deleting anything.
      }
      const hits = new Set((data || []).map((row) => row[column]));
      hits.forEach((id) => found.add(id));
      if ((data?.length || 0) < 1000) break;
      const before = remaining.length;
      remaining = remaining.filter((id) => !hits.has(id));
      if (remaining.length === before) break;
    }
  }
  return found;
}

/** For tables the server may not read directly. */
async function referencedByFunction(db, source, column, ids) {
  const { data, error } = await db.rpc('sample_referenced_ids', { p_table: source, p_column: column, p_ids: ids });
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) {
      console.warn(`[sampleContent] cannot check ${source}.${column} until the sample register migration is applied`);
      return new Set();
    }
    throw error;
  }
  return new Set((data || []).map((row) => (typeof row === 'string' ? row : row.sample_referenced_ids)));
}

/** Map of sample id to the kinds of genuine record that point at it. */
/**
 * Conferences, courses and groups with a part that was added or edited since
 * setup: map of record id to what changed.
 */
async function partsInUse(db, table, ids, seeded, records) {
  const changes = new Map();
  for (const [source, rule] of Object.entries(SAMPLE_PARTS)) {
    if (rule.root !== table || !rule.parent) continue;
    const written = new Set((seeded.get(source) || []).map((row) => row.id));
    const listed = new Set(records.filter((row) => row.source === source).map((row) => row.ref));
    for (const [parentTable, column] of rule.parent) {
      const owners = parentTable === table ? new Map(ids.map((id) => [id, id]))
        : new Map((seeded.get(parentTable) || []).map((row) => [row.id, row.owner]));
      for (const chunk of chunks([...owners.keys()])) {
        const rows = await allRows(() => db.from(source).select(`id, ${column}`).in(column, chunk).order('id'));
        for (const row of rows) {
          if (written.has(row.id)) continue;
          const owner = owners.get(row[column]);
          if (!changes.has(owner)) changes.set(owner, new Set());
          changes.get(owner).add(listed.has(String(row.id)) ? 'edited since it was created' : `in use by your workspace data (${words(source)})`);
        }
      }
    }
  }
  return changes;
}

async function references(db, tenantId, table, ids, removing, skip) {
  const links = new Map();
  const note = (id, source) => {
    if (!links.has(id)) links.set(id, new Set());
    links.get(id).add(words(source));
  };
  const rule = SAMPLE_TYPES[table];
  await inParallel(rule.blocking || [], async ([source, column]) => {
    (await referencedIn(db, tenantId, source, column, ids, removing, skip)).forEach((id) => note(id, source));
  });
  // References held in list columns.
  for (const [source, column] of rule.listed || []) {
    const rows = await allRows(() => db.from(source).select(`id, ${column}`)
      .eq('tenant_id', tenantId).not(column, 'is', null).order('id'));
    const gone = new Set(SAMPLE_TYPES[source] ? removing.get(source) : skip(source));
    const text = JSON.stringify(rows.filter((row) => !gone.has(row.id)));
    ids.filter((id) => text.includes(id)).forEach((id) => note(id, source));
  }
  return links;
}

/** Telemetry, per-viewer state and automatic memberships go with the item. */
async function removeOwned(db, table, id, seeded) {
  // What setup wrote as part of this record goes with it, children first.
  for (const [source, rule] of Object.entries(SAMPLE_PARTS).reverse()) {
    if (rule.root !== table) continue;
    const own = (seeded.get(source) || []).filter((row) => row.owner === id).map((row) => row.id);
    for (const chunk of chunks(own)) {
      for (const [owned, column] of [...(rule.owned || []), [source, 'id']]) {
        const { error } = await db.from(owned).delete().in(column, chunk);
        if (error && !ABSENT.has(error.code)) console.warn(`[sampleContent] could not clear ${owned}:`, error.message);
      }
    }
  }
  if (table === 'member') {
    const { error } = await db.from('member_group_assignment').delete().eq('member_id', id).eq('assignment_source', 'automatic');
    if (error && !ABSENT.has(error.code)) console.warn('[sampleContent] could not clear automatic groups:', error.message);
  }
  await inParallel(SAMPLE_TYPES[table].owned || [], async ([source, column]) => {
    const { error } = await db.from(source).delete().eq(column, id);
    // A leftover here either cascades or blocks the parent delete, which reports it.
    if (error && !ABSENT.has(error.code)) console.warn(`[sampleContent] could not clear ${source}:`, error.message);
  });
}

/** Seeded child rows, deepest first. A failure leaves the parent delete to report it. */
async function removeParts(db, deletions, removed) {
  for (const { table, ids } of deletions) {
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      const { error } = await db.from(table).delete().in('id', batch);
      if (error) console.warn(`[sampleContent] could not clear ${table}:`, error.message);
      else removed.push(...batch.map((id) => [table, id]));
    }
  }
}

/** Parts that went with their parent, or were deleted by hand, leave the register. */
async function forgetMissingParts(db, tenantId, records) {
  for (const table of SAMPLE_PART_TABLES.keys()) {
    const ids = records.filter((row) => row.source === table).map((row) => row.ref);
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      const present = new Set((await allRows(() => db.from(table).select('id').in('id', batch).order('id')))
        .map((row) => String(row.id)));
      for (const id of batch.filter((ref) => !present.has(ref))) await forgetSample(db, tenantId, 'record', table, id);
    }
  }
}

async function removeFromSearch(db, table, id, tenantId) {
  if (!SAMPLE_TYPES[table].indexed) return;
  try {
    const { deleteMemberContentChunks } = await import('./memberContentIndexer.js');
    await deleteMemberContentChunks(SAMPLE_TYPES[table].indexed, id, { supabase: db, tenantId });
  } catch (error) {
    // The nightly orphan sweep removes anything left behind.
    console.warn('[sampleContent] could not clear the search index:', error.message);
  }
}

async function fileInUse(db, tenantId, path) {
  const needles = [path, path.split('/').map(encodeURIComponent).join('/')];
  for (const table of FILE_REFERRERS) {
    const rows = await allRows(() => db.from(table).select('*')
      .eq(table === 'tenant' ? 'id' : 'tenant_id', tenantId).order('id'));
    const text = JSON.stringify(rows);
    if (needles.some((needle) => text.includes(needle))) return true;
  }
  return false;
}

/** Seeded files, after the records that used them have gone. */
async function removeFiles(db, tenantId, assets, kept) {
  let removed = 0;
  for (const asset of assets) {
    const item = { type: 'file', name: asset.ref.split('/').pop() };
    if (asset.kept) { kept.push({ ...item, reason: 'you chose to keep it' }); continue; }
    try {
      if (await fileInUse(db, tenantId, asset.ref)) {
        kept.push({ ...item, reason: 'also used by other content' });
        continue;
      }
      const { error } = await db.storage.from(asset.source).remove([asset.ref]);
      if (error) throw error;
      if (asset.snapshot?.bytes) {
        const counted = await db.rpc('increment_tenant_storage_bytes', { p_tenant_id: tenantId, p_delta: -asset.snapshot.bytes });
        if (counted.error) console.warn('[sampleContent] could not count the freed storage:', counted.error.message);
      }
      await forgetSample(db, tenantId, 'asset', asset.source, asset.ref);
      removed += 1;
    } catch (error) {
      console.error('[sampleContent] could not remove a sample file:', error.message);
      kept.push({ ...item, reason: 'could not be deleted yet; try again' });
    }
  }
  return removed;
}

async function loadSamples(db, tenantId) {
  const register = await readRegister(db, tenantId);
  const records = register.rows.filter((row) => row.kind === 'record');
  const entry = new Map(records.map((row) => [`${row.source}:${row.ref}`, row]));
  const registered = (table) => records.filter((row) => row.source === table).map((row) => row.ref);
  const tables = [];
  for (const table of typesInOrder()) {
    tables.push({ table, rows: await sampleRows(db, tenantId, table, registered(table)), registered: registered(table) });
  }
  return { register, records, entry, tables, assets: register.rows.filter((row) => row.kind === 'asset') };
}

/**
 * Seeded parts that still hold what was seeded (`seeded`), and listed ones that
 * no longer exist (`gone`). A changed row counts as genuine.
 */
async function loadSeededParts(db, records) {
  const seeded = new Map();
  const gone = [];
  for (const [source, rule] of Object.entries(SAMPLE_PARTS)) {
    const listed = records.filter((row) => row.source === source);
    const rows = [];
    for (const chunk of chunks(listed)) {
      rows.push(...await allRows(() => db.from(source).select('*').in('id', chunk.map((row) => row.ref)).order('id')));
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    gone.push(...listed.filter((row) => !byId.has(row.ref)).map((row) => [source, row.ref]));
    seeded.set(source, listed.filter((row) => byId.has(row.ref) && Object.entries(compared(source, byId.get(row.ref)))
      .every(([field, value]) => normalise(value) === normalise(row.snapshot?.[field])))
      .map((row) => ({ id: row.ref, owner: rule.column ? byId.get(row.ref)[rule.column] : row.snapshot?.owner })));
  }
  return { seeded, gone };
}

/** What an administrator can see and choose to keep. */
export async function listSampleContent(tenantId, { db = supabase } = {}) {
  const { register, entry, tables, assets } = await loadSamples(db, tenantId);
  return {
    success: true,
    keepAvailable: register.available,
    items: tables.flatMap(({ table, rows }) => rows.map((row) => ({
      type: table, id: row.id, name: nameOf(row), kept: !!entry.get(`${table}:${row.id}`)?.kept,
    }))),
    files: assets.length,
  };
}

/** The assistant's sample question cards go with the content they ask about. */
async function removeSampleSuggestions(db, tenantId) {
  const { data, error } = await db.from('tenant').select('settings').eq('id', tenantId).single();
  if (error || !data?.settings?.[SUGGESTIONS_KEY]) return;
  const { [SUGGESTIONS_KEY]: _samples, ...settings } = data.settings;
  const saved = await db.from('tenant').update({ settings }).eq('id', tenantId);
  if (saved.error) console.warn('[sampleContent] could not remove sample suggestions:', saved.error.message);
}

export async function removeSampleContent(tenantId, { db = supabase } = {}) {
  if (!tenantId || !db) return { success: false };
  const { data: tenant, error: tenantError } = await db.from('tenant')
    .select('onboarding_data').eq('id', tenantId).single();
  if (tenantError) throw tenantError;
  const snapshot = tenant?.onboarding_data?.[SNAPSHOT_KEY];
  const pack = getPersonaPack(tenant?.onboarding_data?.persona);
  const { records, entry, tables, assets } = await loadSamples(db, tenantId);

  // Decide everything before deleting anything.
  const removing = new Map();
  const plan = [];
  const kept = [];
  const { seeded, gone } = await loadSeededParts(db, records);
  // Rows that go with a record being removed, by table.
  const going = new Map();
  const partIds = [];
  // Seeded parts never keep their owner; they keep other records only while the owner stays.
  const skipFor = (table) => (source) => {
    const rule = SAMPLE_PARTS[source];
    if (!rule) return going.get(source) || [];
    const parts = seeded.get(source) || [];
    return (table === rule.root ? parts : parts.filter((row) => removing.get(rule.root)?.has(row.owner)))
      .map((row) => row.id);
  };
  for (const { table, rows, registered } of tables) {
    const present = new Set(rows.map((row) => String(row.id)));
    gone.push(...registered.filter((id) => !present.has(id)).map((id) => [table, id]));
    if (!rows.length) continue;
    const skip = skipFor(table);
    const links = await references(db, tenantId, table, rows.map((row) => row.id), removing, skip);
    const changed = await partsInUse(db, table, rows.map((row) => row.id), seeded, records);
    const staying = new Map();
    const leaving = new Map();
    const insides = new Map();
    for (const row of rows) {
      const listed = entry.get(`${table}:${row.id}`);
      const also = await SAMPLE_TYPES[table].usedBy?.(db, row, skip, removing);
      const inside = await inspectParts(db, SAMPLE_TYPES[table], row, entry, differs);
      const extra = [...(also ? [also] : []), ...[...inside.genuine].map(words)];
      const used = extra.length ? new Set([...(links.get(row.id) || []), ...extra]) : links.get(row.id);
      const expected = listed?.snapshot || snapshot?.[row.id] || (SAMPLE_TYPES[table].editable && packValues(table, row, pack));
      const reason = listed?.kept ? 'you chose to keep it'
        // Deleting a linked record would delete it in the CRM too.
        : row.zoho_crm_id || row.zoho_organization_id ? 'linked to a CRM record'
        : used ? `in use by your workspace data (${[...used].sort().join(', ')})`
          : inside.edited || isEdited(table, row, expected) ? 'edited since it was created'
            : [...(changed.get(row.id) || [])].sort()[0] || null;
      if (reason) staying.set(row.id, { row, reason });
      else leaving.set(row.id, row);
      insides.set(row.id, inside);
    }
    // A record that stays keeps the records of its own kind that it needs.
    const [source, from, to] = SAMPLE_TYPES[table].requires || [];
    for (let queue = source ? [...staying.keys()] : []; queue.length;) {
      const needed = await allRows(() => db.from(source).select(`id, ${to}`).in(from, queue).order('id'));
      queue = [];
      for (const link of needed) {
        const row = leaving.get(link[to]);
        if (!row) continue;
        leaving.delete(row.id);
        staying.set(row.id, { row, reason: 'needed by a record you are keeping' });
        queue.push(row.id);
      }
    }
    for (const { row, reason } of staying.values()) kept.push({ type: table, id: row.id, name: nameOf(row), reason });
    for (const row of leaving.values()) {
      if (!removing.has(table)) removing.set(table, new Set());
      removing.get(table).add(row.id);
      const { deletions, present: inside } = insides.get(row.id);
      plan.push({ table, row, deletions });
      for (const [source, ids] of inside) going.set(source, [...(going.get(source) || []), ...ids]);
    }
  }
  // Never delete something this code has no dependency rules for.
  for (const listed of records.filter((row) => !SAMPLE_TYPES[row.source] && !SAMPLE_PARTS[row.source]
    && !SAMPLE_PART_TABLES.has(row.source))) {
    kept.push({ type: listed.source, id: listed.ref, name: words(listed.source), reason: 'cannot be removed automatically' });
  }

  const removed = Object.fromEntries(typesInOrder().map((table) => [table, 0]));
  for (const { table, row, deletions } of plan) {
    await removeOwned(db, table, row.id, seeded);
    await removeParts(db, deletions, partIds);
    let query;
    if (SAMPLE_TYPES[table].remove) query = SAMPLE_TYPES[table].remove(db, row, tenantId);
    else {
      query = db.from(table).delete({ count: 'exact' }).eq('id', row.id).eq('tenant_id', tenantId);
      if (SAMPLE_FLAG_TABLES.has(table)) query = query.eq('is_sample', true);
    }
    const { count, error } = await query;
    if (error) {
      console.error(`[sampleContent] could not remove ${table}:`, error.message);
      kept.push({ type: table, id: row.id, name: nameOf(row), reason: 'still linked to other records' });
      continue;
    }
    removed[table] += count || 0;
    // Before it is forgotten: the database only purges a listed sample group.
    if (table === 'member_group') {
      const purged = await db.rpc('sample_purge_group_history', { p_tenant_id: tenantId, p_group_id: row.id });
      if (purged.error) console.warn('[sampleContent] could not clear group history:', purged.error.message);
    }
    await removeFromSearch(db, table, row.id, tenantId);
    await forgetSample(db, tenantId, 'record', table, row.id);
  }
  for (const [table, id] of gone) await forgetSample(db, tenantId, 'record', table, id);
  // Parts deleted with their owners, by us or by the database.
  for (const [source, id] of (await loadSeededParts(db, records)).gone) await forgetSample(db, tenantId, 'record', source, id);

  for (const [table, id] of partIds) await forgetSample(db, tenantId, 'record', table, id);
  await forgetMissingParts(db, tenantId, records);

  const files = await removeFiles(db, tenantId, assets, kept);
  if (files) removed.file = files;
  await removeSampleSuggestions(db, tenantId);
  return { success: true, removed, kept };
}
