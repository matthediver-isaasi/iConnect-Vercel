/**
 * Sample content: what was seeded, and removing it without harming real data.
 *
 * A sample record is kept when an administrator chose to keep it, when genuine
 * data refers to it, when it no longer matches what was seeded, or when any of
 * those cannot be established. Removal can be repeated safely.
 */
import { supabase } from './database.js';
import { getPersonaPack } from './personaSeedPacks.js';
import { ABSENT, SAMPLE_FLAG_TABLES } from './sampleGuard.js';
import { forgetSample, readRegister } from './sampleRegister.js';
import { SAMPLE_REFERENCES, SAMPLE_VALUE_TABLES } from './sampleReferences.js';

export const SNAPSHOT_KEY = 'sample_snapshot';

/**
 * Removal rules per type. `order` puts children before parents (a kept member
 * keeps its sample organisation). A new sample type declares its rule here;
 * a registered record without one is kept and reported.
 */
export const SAMPLE_TYPES = {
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
      for (const source of Object.keys(SAMPLE_VALUE_TABLES)) {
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
  blog_post: {
    order: 20, ...SAMPLE_REFERENCES.blog_post, indexed: 'blog_post',
    editable: ['title', 'summary', 'content', 'feature_image_url', 'status'],
  },
  resource: {
    order: 30, ...SAMPLE_REFERENCES.resource, indexed: 'resource',
    editable: ['title', 'description', 'resource_type', 'target_url', 'image_url', 'status'],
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
  'email_template', 'email_campaign'];

const typesInOrder = () => Object.keys(SAMPLE_TYPES).sort((a, b) => SAMPLE_TYPES[a].order - SAMPLE_TYPES[b].order);
const normalise = (value) => (value === null || value === undefined ? '' : JSON.stringify(value));
const pick = (table, row) => Object.fromEntries(SAMPLE_TYPES[table].editable.map((field) => [field, row[field] ?? null]));
const nameOf = (row) => row.title || row.label || row.name || `${row.first_name || ''} ${row.last_name || ''}`.trim() || row.email
  || (row.attendee_email && `${row.attendee_first_name || ''} ${row.attendee_last_name || ''}: ${row.event_name || 'registration'}`) || 'Sample record';
const words = (table) => table.replace(/^i_?edit_/, 'page_').replaceAll('_', ' ');

/** What to remember about a seeded row, to tell later whether it was edited. */
export function snapshotOf(table, row) {
  if (SAMPLE_VALUE_TABLES[table]) return { value: row.value };
  return SAMPLE_TYPES[table] ? pick(table, row) : null;
}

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
      && row.email?.startsWith(`${m.email_suffix}+`) && row.email.endsWith('@example.invalid'));
    return seeded ? { job_title: null, mobile: null, biography: null } : null;
  }
  const list = { event: pack.events, blog_post: pack.blog_posts, resource: pack.resources }[table];
  const seeded = list?.find((item) => item.title === row.title);
  if (!seeded) return null;
  if (table === 'event') return { summary: seeded.summary, description: null, location: null, image_url: null, status: 'published' };
  if (table === 'blog_post') return { summary: seeded.summary, content: `<p>${seeded.summary}</p>`, feature_image_url: null, status: 'published' };
  return { description: seeded.description, target_url: 'https://example.com', resource_type: 'external_link', image_url: null };
}

function isEdited(table, row, expected) {
  if (!SAMPLE_TYPES[table].editable) return false;
  return !expected || Object.entries(expected).some(([field, value]) => normalise(row[field]) !== normalise(value));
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
    const text = JSON.stringify(rows.filter((row) => !removing.get(source)?.has(row.id)));
    ids.filter((id) => text.includes(id)).forEach((id) => note(id, source));
  }
  return links;
}

/** Telemetry, per-viewer state and automatic memberships go with the item. */
async function removeOwned(db, table, id, seeded) {
  // Profile values written by setup go with their owner.
  for (const [source, rule] of Object.entries(SAMPLE_VALUE_TABLES)) {
    if (rule.owner !== table) continue;
    const own = (seeded.get(source) || []).filter((value) => value.owner === id).map((value) => value.id);
    if (!own.length) continue;
    const { error } = await db.from(source).delete().in('id', own);
    if (error && !ABSENT.has(error.code)) console.warn(`[sampleContent] could not clear ${source}:`, error.message);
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
 * Seeded profile values that still hold what was seeded (`seeded`), and listed
 * ones that no longer exist (`gone`). A changed value counts as genuine.
 */
async function loadSeededValues(db, records) {
  const seeded = new Map();
  const gone = [];
  for (const [source, rule] of Object.entries(SAMPLE_VALUE_TABLES)) {
    const listed = records.filter((row) => row.source === source);
    const rows = [];
    for (let i = 0; i < listed.length; i += 100) {
      rows.push(...await allRows(() => db.from(source).select(`id, value, ${rule.column}`)
        .in('id', listed.slice(i, i + 100).map((row) => row.ref)).order('id')));
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    gone.push(...listed.filter((row) => !byId.has(row.ref)).map((row) => [source, row.ref]));
    seeded.set(source, listed.filter((row) => byId.has(row.ref)
      && normalise(byId.get(row.ref).value) === normalise(row.snapshot?.value))
      .map((row) => ({ id: row.ref, owner: byId.get(row.ref)[rule.column] })));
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
  const { seeded, gone } = await loadSeededValues(db, records);
  // Seeded values never keep their owner; they keep a field only while the owner stays.
  const skipFor = (table) => (source) => {
    const rule = SAMPLE_VALUE_TABLES[source];
    if (!rule) return [];
    const values = seeded.get(source) || [];
    return (table === rule.owner ? values : values.filter((value) => removing.get(rule.owner)?.has(value.owner)))
      .map((value) => value.id);
  };
  for (const { table, rows, registered } of tables) {
    const present = new Set(rows.map((row) => String(row.id)));
    gone.push(...registered.filter((id) => !present.has(id)).map((id) => [table, id]));
    if (!rows.length) continue;
    const skip = skipFor(table);
    const links = await references(db, tenantId, table, rows.map((row) => row.id), removing, skip);
    for (const row of rows) {
      const listed = entry.get(`${table}:${row.id}`);
      const also = await SAMPLE_TYPES[table].usedBy?.(db, row, skip);
      const used = also ? new Set([...(links.get(row.id) || []), also]) : links.get(row.id);
      const expected = listed?.snapshot || snapshot?.[row.id] || (SAMPLE_TYPES[table].editable && packValues(table, row, pack));
      const reason = listed?.kept ? 'you chose to keep it'
        // Deleting a linked record would delete it in the CRM too.
        : row.zoho_crm_id || row.zoho_organization_id ? 'linked to a CRM record'
        : used ? `in use by your workspace data (${[...used].sort().join(', ')})`
          : isEdited(table, row, expected) ? 'edited since it was created' : null;
      if (reason) kept.push({ type: table, id: row.id, name: nameOf(row), reason });
      else {
        if (!removing.has(table)) removing.set(table, new Set());
        removing.get(table).add(row.id);
        plan.push({ table, row });
      }
    }
  }
  // Never delete something this code has no dependency rules for.
  for (const listed of records.filter((row) => !SAMPLE_TYPES[row.source] && !SAMPLE_VALUE_TABLES[row.source])) {
    kept.push({ type: listed.source, id: listed.ref, name: words(listed.source), reason: 'cannot be removed automatically' });
  }

  const removed = Object.fromEntries(typesInOrder().map((table) => [table, 0]));
  for (const { table, row } of plan) {
    await removeOwned(db, table, row.id, seeded);
    let query = db.from(table).delete({ count: 'exact' }).eq('id', row.id).eq('tenant_id', tenantId);
    if (SAMPLE_FLAG_TABLES.has(table)) query = query.eq('is_sample', true);
    const { count, error } = await query;
    if (error) {
      console.error(`[sampleContent] could not remove ${table}:`, error.message);
      kept.push({ type: table, id: row.id, name: nameOf(row), reason: 'still linked to other records' });
      continue;
    }
    removed[table] += count || 0;
    await removeFromSearch(db, table, row.id, tenantId);
    await forgetSample(db, tenantId, 'record', table, row.id);
  }
  for (const [table, id] of gone) await forgetSample(db, tenantId, 'record', table, id);
  // Values deleted with their owners, by us or by the database.
  for (const [source, id] of (await loadSeededValues(db, records)).gone) await forgetSample(db, tenantId, 'record', source, id);

  const files = await removeFiles(db, tenantId, assets, kept);
  if (files) removed.file = files;
  return { success: true, removed, kept };
}
