/**
 * Task #6456 — Import Global Schools Forum (GSF) resources and collections
 * from attached_assets/Resources_and_Collections_test_import_1797509771170.xlsx
 * into the live DEST database for tenant `gsf`
 * (21296ad6-1350-483a-a90c-1b06ece70501).
 *
 * Dry-run by default. Pass `--apply` to write to DEST.
 *
 * Usage:
 *   node scripts/import-gsf-resources.mjs
 *   node scripts/import-gsf-resources.mjs --apply
 *   node scripts/import-gsf-resources.mjs --xlsx=<path> --tenant=<uuid>
 */
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import XLSX from 'xlsx';
import { extractVideoEmbedSrc } from '../client/src/lib/resourceVideoEmbed.mjs';

export const DEFAULT_TENANT_ID = '21296ad6-1350-483a-a90c-1b06ece70501';
export const DEFAULT_XLSX_PATH =
  './attached_assets/Resources_and_Collections_test_import_1797509771170.xlsx';
export const SHEETS = ['Individual resources', 'Collections'];

const COL = {
  title: 0,
  description: 1,
  typeFormat: 2,
  tags: 3,
  educationPhase: 4,
  focusArea: 5,
  dateCreated: 6,
  resourceId: 7,
  adminUrl: 8,
  downloadUrl: 9,
  notes: 22,
};

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  'www.youtube-nocookie.com',
  'youtube-nocookie.com',
]);

export function normalizeTitle(title) {
  return String(title ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeDescription(raw) {
  return String(raw ?? '')
    .replace(/\r\n/g, '\n')
    .trim();
}

export function splitPipeValues(raw) {
  return String(raw ?? '')
    .split('|')
    .map((v) => v.trim())
    .filter((v) => v && v.toUpperCase() !== 'NULL');
}

export function excelSerialToIso(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = Math.round((raw - 25569) * 86400) * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const str = String(raw).trim();
  if (!str) return null;
  if (/^\d+(\.\d+)?$/.test(str)) {
    return excelSerialToIso(Number(str));
  }
  const dmy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    return new Date(Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd))).toISOString();
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function cleanTargetUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed.toUpperCase() === 'NULL') {
    return { url: '', cleaned: false };
  }
  // Handle malformed pasted iframe fragments such as:
  // https://www.youtube.com/embed/ID?si=... " title="YouTube video player"...></iframe>
  if (/^https?:\/\//i.test(trimmed) && /[\s"'<>]/.test(trimmed)) {
    const cleaned = trimmed.replace(/[\s"'<>].*$/, '').trim();
    return { url: cleaned, cleaned: cleaned !== trimmed };
  }
  return { url: trimmed, cleaned: false };
}

export function inferResourceType(targetUrl) {
  const url = String(targetUrl ?? '').trim();
  if (/\/wp-content\/uploads\//i.test(url)) {
    return 'download';
  }
  try {
    const parsed = new URL(url);
    if (YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())) {
      return 'video';
    }
  } catch {
    // Fall through to external_link
  }
  return 'external_link';
}

export function isSupabaseStorageUrl(url) {
  return /\/storage\/v1\/object\//i.test(String(url ?? ''));
}

export function isCollectionHeaderRow(sheetName, row) {
  if (sheetName !== 'Collections') return false;
  const desc = String(row[COL.description] ?? '').trim();
  const typeFormat = String(row[COL.typeFormat] ?? '').trim();
  const resourceId = String(row[COL.resourceId] ?? '').trim();
  const downloadUrl = String(row[COL.downloadUrl] ?? '').trim();
  return !resourceId && !downloadUrl && !typeFormat && /^\d+\s+resources?$/i.test(desc);
}

export function parseWorkbook(xlsxPath = DEFAULT_XLSX_PATH) {
  const wb = XLSX.readFile(xlsxPath);
  const rawValidRows = [];
  const ignoredCollectionHeaders = [];
  const skippedDrafts = [];
  const skippedMissingUrl = [];
  const cleanedUrls = [];
  const usedByCategory = {
    Collection: new Set(),
    'Focus Area': new Set(),
    'Education Phase': new Set(),
    'Resource Type': new Set(),
  };

  for (const sheetName of SHEETS) {
    const ws = wb.Sheets[sheetName];
    if (!ws) {
      throw new Error(
        `Sheet "${sheetName}" not found in ${xlsxPath}. Available: ${wb.SheetNames.join(', ')}`,
      );
    }
    const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
    for (let i = 1; i < matrix.length; i++) {
      const r = matrix[i];
      const hasAny = r.some((c) => String(c ?? '').trim() !== '');
      if (!hasAny) continue;

      const rowNum = i + 1;
      const title = String(r[COL.title] ?? '').trim();
      const description = normalizeDescription(r[COL.description]);
      const resourceId = String(r[COL.resourceId] ?? '').trim();
      const notes = String(r[COL.notes] ?? '').trim();

      if (isCollectionHeaderRow(sheetName, r)) {
        ignoredCollectionHeaders.push({ sheet: sheetName, rowNum, title, label: description });
        continue;
      }

      if (/^dummy data:/i.test(title) || notes.toLowerCase() === 'website status: draft') {
        skippedDrafts.push({
          sheet: sheetName,
          rowNum,
          resourceId,
          title,
          reason: notes || 'DUMMY DATA draft row',
        });
        continue;
      }

      const { url: target_url, cleaned } = cleanTargetUrl(r[COL.downloadUrl]);
      if (!target_url) {
        skippedMissingUrl.push({
          sheet: sheetName,
          rowNum,
          resourceId,
          title,
          rawUrl: String(r[COL.downloadUrl] ?? '').trim() || '(empty)',
        });
        continue;
      }
      if (cleaned) {
        cleanedUrls.push({
          sheet: sheetName,
          rowNum,
          resourceId,
          title,
          rawUrl: String(r[COL.downloadUrl] ?? '').trim(),
          cleanedUrl: target_url,
        });
      }

      const release_date = excelSerialToIso(r[COL.dateCreated]);
      if (r[COL.dateCreated] !== '' && r[COL.dateCreated] != null && !release_date) {
        throw new Error(
          `Unparseable Date created on ${sheetName} row ${rowNum} ("${title}"): ${r[COL.dateCreated]}`,
        );
      }

      const resource_type = inferResourceType(target_url);
      if (resource_type === 'video') {
        const embedSrc = extractVideoEmbedSrc(target_url);
        if (!embedSrc) {
          throw new Error(
            `YouTube video URL failed embed extraction on ${sheetName} row ${rowNum} ("${title}"): ${target_url}`,
          );
        }
      }

      const collectionSubs = splitPipeValues(r[COL.tags]);
      const focusAreaSubs = splitPipeValues(r[COL.focusArea]);
      const eduPhaseSubs = splitPipeValues(r[COL.educationPhase]);
      const typeFormatSubs = splitPipeValues(r[COL.typeFormat]);

      for (const s of collectionSubs) usedByCategory.Collection.add(s);
      for (const s of focusAreaSubs) usedByCategory['Focus Area'].add(s);
      for (const s of eduPhaseSubs) usedByCategory['Education Phase'].add(s);
      for (const s of typeFormatSubs) usedByCategory['Resource Type'].add(s);

      const subcategories = [
        ...new Set([...collectionSubs, ...focusAreaSubs, ...eduPhaseSubs, ...typeFormatSubs]),
      ];

      const is_public = notes.toLowerCase() !== 'website status: private';

      rawValidRows.push({
        sheet: sheetName,
        rowNum,
        resourceId,
        title,
        description,
        target_url,
        resource_type,
        release_date,
        is_public,
        subcategories,
      });
    }
  }

  // Collapse exact duplicate source rows:
  // same non-empty Resource ID, OR identical (normalizedTitle + target_url).
  const deduped = [];
  const byResId = new Map();
  const byTitleUrl = new Map();
  const collapsedDuplicates = [];

  for (const row of rawValidRows) {
    const tuKey = `${normalizeTitle(row.title)}|||${row.target_url}`;
    const existing =
      (row.resourceId ? byResId.get(row.resourceId) : null) || byTitleUrl.get(tuKey) || null;

    if (existing) {
      const mergedSubs = [...new Set([...existing.subcategories, ...row.subcategories])];
      existing.subcategories = mergedSubs;
      if (!existing.description && row.description) {
        existing.description = row.description;
      }
      if (!row.is_public) {
        existing.is_public = false;
      }
      existing.sources.push({ sheet: row.sheet, rowNum: row.rowNum, resourceId: row.resourceId });
      collapsedDuplicates.push({
        kept: {
          sheet: existing.sheet,
          rowNum: existing.rowNum,
          resourceId: existing.resourceId,
          title: existing.title,
        },
        collapsed: {
          sheet: row.sheet,
          rowNum: row.rowNum,
          resourceId: row.resourceId,
          title: row.title,
        },
        target_url: existing.target_url,
        mergedSubcategories: mergedSubs,
      });
    } else {
      const item = {
        ...row,
        sources: [{ sheet: row.sheet, rowNum: row.rowNum, resourceId: row.resourceId }],
      };
      deduped.push(item);
      if (row.resourceId) byResId.set(row.resourceId, item);
      byTitleUrl.set(tuKey, item);
    }
  }

  // Detect remaining shared-URL and shared-title pairs for review.
  const urlGroups = new Map();
  const titleGroups = new Map();
  for (const item of deduped) {
    if (!urlGroups.has(item.target_url)) urlGroups.set(item.target_url, []);
    urlGroups.get(item.target_url).push(item);

    const tKey = normalizeTitle(item.title);
    if (!titleGroups.has(tKey)) titleGroups.set(tKey, []);
    titleGroups.get(tKey).push(item);
  }

  const sharedUrlPairs = [];
  for (const [url, items] of urlGroups) {
    if (items.length > 1) {
      sharedUrlPairs.push({
        target_url: url,
        items: items.map((i) => ({
          sheet: i.sheet,
          rowNum: i.rowNum,
          resourceId: i.resourceId,
          title: i.title,
        })),
      });
    }
  }

  const sharedTitlePairs = [];
  for (const [, items] of titleGroups) {
    if (items.length > 1) {
      sharedTitlePairs.push({
        title: items[0].title,
        items: items.map((i) => ({
          sheet: i.sheet,
          rowNum: i.rowNum,
          resourceId: i.resourceId,
          target_url: i.target_url,
        })),
      });
    }
  }

  return {
    resources: deduped,
    rawValidCount: rawValidRows.length,
    ignoredCollectionHeaders,
    skippedDrafts,
    skippedMissingUrl,
    cleanedUrls,
    collapsedDuplicates,
    sharedUrlPairs,
    sharedTitlePairs,
    usedByCategory,
  };
}

function sameTimestamp(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const pa = Date.parse(a);
  const pb = Date.parse(b);
  if (Number.isNaN(pa) || Number.isNaN(pb)) return String(a) === String(b);
  return pa === pb;
}

function sameStringArray(a, b) {
  const arrA = Array.isArray(a) ? a : [];
  const arrB = Array.isArray(b) ? b : [];
  if (arrA.length !== arrB.length) return false;
  for (let i = 0; i < arrA.length; i++) {
    if (arrA[i] !== arrB[i]) return false;
  }
  return true;
}

export function planCategoryUpdates(existingCategories, usedByCategory) {
  const byName = new Map(existingCategories.map((c) => [c.name, c]));
  const updates = [];

  for (const [catName, usedSet] of Object.entries(usedByCategory)) {
    const cat = byName.get(catName);
    if (!cat) {
      throw new Error(`GSF is missing expected resource_category "${catName}"`);
    }
    const existingSubs = Array.isArray(cat.subcategories) ? cat.subcategories : [];
    const existingSet = new Set(existingSubs);
    const toAppend = [...usedSet].filter((s) => !existingSet.has(s)).sort();
    if (toAppend.length > 0) {
      updates.push({
        id: cat.id,
        name: cat.name,
        toAppend,
        newSubcategories: [...existingSubs, ...toAppend],
      });
    }
  }

  return updates;
}

export function planResourceOperations(parsedResources, existingResources, tenantId = DEFAULT_TENANT_ID) {
  const matchedExistingIds = new Set();

  // Build lookup indices over existing DB rows.
  const byTitleAndUrl = new Map();
  const storageByTitle = new Map();

  for (const row of existingResources) {
    const tKey = normalizeTitle(row.title);
    const tuKey = `${tKey}|||${String(row.target_url ?? '').trim()}`;
    if (!byTitleAndUrl.has(tuKey)) byTitleAndUrl.set(tuKey, []);
    byTitleAndUrl.get(tuKey).push(row);

    if (isSupabaseStorageUrl(row.target_url)) {
      if (!storageByTitle.has(tKey)) storageByTitle.set(tKey, []);
      storageByTitle.get(tKey).push(row);
    }
  }

  const inserts = [];
  const updates = [];
  const noops = [];

  for (const item of parsedResources) {
    const tKey = normalizeTitle(item.title);
    const tuKey = `${tKey}|||${item.target_url}`;

    // Priority 1: exact (normalizedTitle, target_url) match
    let existing =
      (byTitleAndUrl.get(tuKey) || []).find((r) => !matchedExistingIds.has(r.id)) || null;
    let isStorageEnrichment = false;

    // Priority 2: title match against an already-imported Supabase storage resource
    if (!existing) {
      existing =
        (storageByTitle.get(tKey) || []).find((r) => !matchedExistingIds.has(r.id)) || null;
      if (existing) {
        isStorageEnrichment = true;
      }
    }

    if (!existing) {
      inserts.push({
        item,
        payload: {
          tenant_id: tenantId,
          title: item.title,
          description: item.description,
          target_url: item.target_url,
          resource_type: item.resource_type,
          open_in_new_tab: true,
          release_date: item.release_date,
          is_public: item.is_public,
          subcategories: item.subcategories,
          status: 'active',
          allowed_role_ids: [],
          linked_events: [],
          tags: [],
          author_id: '',
          author_name: '',
          image_url: '',
          folder_id: null,
        },
      });
      continue;
    }

    matchedExistingIds.add(existing.id);

    if (isStorageEnrichment) {
      // Preserve existing Supabase storage target_url, image_url, is_public,
      // allowed_role_ids, resource_type, etc.; enrich description, release_date,
      // and merged subcategories.
      const mergedSubs = [
        ...new Set([
          ...(Array.isArray(existing.subcategories) ? existing.subcategories : []),
          ...item.subcategories,
        ]),
      ];
      const patch = {};
      if ((existing.description ?? '') !== item.description) {
        patch.description = item.description;
      }
      if (!sameTimestamp(existing.release_date, item.release_date)) {
        patch.release_date = item.release_date;
      }
      if (!sameStringArray(existing.subcategories, mergedSubs)) {
        patch.subcategories = mergedSubs;
      }

      if (Object.keys(patch).length === 0) {
        noops.push({ id: existing.id, title: item.title, preservedStorageUrl: true });
      } else {
        updates.push({
          id: existing.id,
          title: item.title,
          preservedStorageUrl: true,
          existingTargetUrl: existing.target_url,
          patch,
        });
      }
      continue;
    }

    // Standard matched resource: only write if any imported field differs.
    const patch = {};
    if ((existing.title ?? '') !== item.title) patch.title = item.title;
    if ((existing.description ?? '') !== item.description) patch.description = item.description;
    if ((existing.target_url ?? '') !== item.target_url) patch.target_url = item.target_url;
    if ((existing.resource_type ?? '') !== item.resource_type) patch.resource_type = item.resource_type;
    if (existing.open_in_new_tab !== true) patch.open_in_new_tab = true;
    if (!sameTimestamp(existing.release_date, item.release_date)) patch.release_date = item.release_date;
    if (existing.is_public !== item.is_public) patch.is_public = item.is_public;
    if (!sameStringArray(existing.subcategories, item.subcategories)) {
      patch.subcategories = item.subcategories;
    }
    if ((existing.status ?? '') !== 'active') patch.status = 'active';

    if (Object.keys(patch).length === 0) {
      noops.push({ id: existing.id, title: item.title, preservedStorageUrl: false });
    } else {
      updates.push({
        id: existing.id,
        title: item.title,
        preservedStorageUrl: false,
        patch,
      });
    }
  }

  const untouchedExisting = existingResources.filter((r) => !matchedExistingIds.has(r.id));

  return { inserts, updates, noops, untouchedExisting };
}

async function fetchAllTenantResources(supabase, tenantId) {
  const rows = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('resource')
      .select(
        'id, title, description, target_url, resource_type, open_in_new_tab, release_date, is_public, subcategories, status, image_url, allowed_role_ids, member_group_id',
      )
      .eq('tenant_id', tenantId)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

async function main() {
  const args = Object.fromEntries(
    process.argv.slice(2).map((a) => {
      const [k, v] = a.replace(/^--/, '').split('=');
      return [k, v ?? true];
    }),
  );

  const APPLY = Boolean(args.apply);
  const TENANT_ID = args.tenant || DEFAULT_TENANT_ID;
  const XLSX_PATH = args.xlsx || DEFAULT_XLSX_PATH;

  const supabaseUrl = process.env.DEST_SUPABASE_URL;
  const supabaseKey = process.env.DEST_SUPABASE_KEY;
  if (!supabaseUrl || !supabaseKey) {
    console.error('DEST_SUPABASE_URL and DEST_SUPABASE_KEY must be set.');
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });

  // Verify target tenant is GSF on DEST.
  const { data: tenant, error: tenantErr } = await supabase
    .from('tenant')
    .select('id, name')
    .eq('id', TENANT_ID)
    .maybeSingle();
  if (tenantErr) throw tenantErr;
  if (!tenant) {
    throw new Error(`Tenant ${TENANT_ID} not found in DEST.`);
  }

  console.log(`=== GSF Resource Import (${APPLY ? 'APPLY' : 'DRY RUN'}) ===`);
  console.log(`Target:   DEST (${new URL(supabaseUrl).host})`);
  console.log(`Tenant:   ${tenant.name} (${tenant.id})`);
  console.log(`Workbook: ${XLSX_PATH}`);

  const parsed = parseWorkbook(XLSX_PATH);

  const { data: categories, error: catErr } = await supabase
    .from('resource_category')
    .select('id, name, subcategories, display_order, excluded_role_ids, subcategory_excluded_role_ids')
    .eq('tenant_id', TENANT_ID)
    .order('display_order', { ascending: true });
  if (catErr) throw catErr;

  const categoryUpdates = planCategoryUpdates(categories || [], parsed.usedByCategory);
  const existingResources = await fetchAllTenantResources(supabase, TENANT_ID);
  const plan = planResourceOperations(parsed.resources, existingResources, TENANT_ID);

  // Breakdown counts
  const typeCounts = { download: 0, video: 0, external_link: 0 };
  let privateCount = 0;
  for (const r of parsed.resources) {
    typeCounts[r.resource_type] = (typeCounts[r.resource_type] || 0) + 1;
    if (!r.is_public) privateCount++;
  }

  console.log('\n--- Workbook Summary ---');
  console.log(`Collection header rows ignored: ${parsed.ignoredCollectionHeaders.length}`);
  console.log(`Draft/DUMMY rows skipped:       ${parsed.skippedDrafts.length}`);
  for (const s of parsed.skippedDrafts) {
    console.log(`  [draft] ${s.sheet} row ${s.rowNum} (ID ${s.resourceId}): "${s.title}" — ${s.reason}`);
  }
  console.log(`Missing/NULL URL rows skipped:  ${parsed.skippedMissingUrl.length}`);
  for (const s of parsed.skippedMissingUrl) {
    console.log(`  [no-url] ${s.sheet} row ${s.rowNum} (ID ${s.resourceId}): "${s.title}" (url=${s.rawUrl})`);
  }
  console.log(`Exact duplicate rows collapsed: ${parsed.collapsedDuplicates.length}`);
  for (const d of parsed.collapsedDuplicates) {
    console.log(
      `  [dedup] "${d.kept.title}" (${d.kept.sheet} r${d.kept.rowNum}/ID ${d.kept.resourceId} + ${d.collapsed.sheet} r${d.collapsed.rowNum}/ID ${d.collapsed.resourceId})`,
    );
  }
  if (parsed.cleanedUrls.length) {
    console.log(`Malformed URLs cleaned:         ${parsed.cleanedUrls.length}`);
    for (const c of parsed.cleanedUrls) {
      console.log(`  [clean-url] ${c.sheet} row ${c.rowNum} "${c.title}" -> ${c.cleanedUrl}`);
    }
  }
  console.log(`Unique valid resources:         ${parsed.resources.length}`);
  console.log(
    `  Types: download=${typeCounts.download}, video=${typeCounts.video}, external_link=${typeCounts.external_link}`,
  );
  console.log(`  Visibility: public=${parsed.resources.length - privateCount}, private=${privateCount}`);

  console.log('\n--- Review Flags ---');
  console.log(`Shared-URL pairs (different titles): ${parsed.sharedUrlPairs.length}`);
  for (const p of parsed.sharedUrlPairs) {
    console.log(`  URL: ${p.target_url}`);
    for (const item of p.items) {
      console.log(`    - ${item.sheet} row ${item.rowNum} (ID ${item.resourceId}): "${item.title}"`);
    }
  }
  console.log(`Shared-title pairs (different URLs): ${parsed.sharedTitlePairs.length}`);
  for (const p of parsed.sharedTitlePairs) {
    console.log(`  Title: "${p.title}"`);
    for (const item of p.items) {
      console.log(`    - ${item.sheet} row ${item.rowNum} (ID ${item.resourceId}): ${item.target_url}`);
    }
  }

  console.log('\n--- Planned Database Changes ---');
  console.log(`Category updates:  ${categoryUpdates.length}`);
  for (const cu of categoryUpdates) {
    console.log(`  + "${cu.name}": append [${cu.toAppend.join(', ')}]`);
  }
  console.log(`Resources insert:  ${plan.inserts.length}`);
  console.log(`Resources update:  ${plan.updates.length}`);
  for (const u of plan.updates) {
    console.log(
      `  ~ ${u.id} "${u.title}" (${u.preservedStorageUrl ? 'preserve storage URL; ' : ''}fields: ${Object.keys(u.patch).join(', ')})`,
    );
  }
  console.log(`Resources no-op:   ${plan.noops.length}`);
  console.log(`Untouched rows:    ${plan.untouchedExisting.length}`);
  for (const r of plan.untouchedExisting) {
    console.log(`  = ${r.id} "${r.title}" (left untouched)`);
  }

  if (!APPLY) {
    console.log('\nDry run complete — no writes performed. Re-run with --apply to write to DEST.');
    return;
  }

  // 1. Apply category updates first.
  let categoriesWritten = 0;
  for (const cu of categoryUpdates) {
    const { error } = await supabase
      .from('resource_category')
      .update({ subcategories: cu.newSubcategories })
      .eq('id', cu.id)
      .eq('tenant_id', TENANT_ID);
    if (error) throw new Error(`Category "${cu.name}" update failed: ${error.message}`);
    categoriesWritten++;
  }

  // 2. Apply resource updates.
  let resourcesUpdated = 0;
  for (const u of plan.updates) {
    const { error } = await supabase
      .from('resource')
      .update(u.patch)
      .eq('id', u.id)
      .eq('tenant_id', TENANT_ID);
    if (error) throw new Error(`Resource "${u.title}" (${u.id}) update failed: ${error.message}`);
    resourcesUpdated++;
  }

  // 3. Apply resource inserts in batches of 50.
  let resourcesInserted = 0;
  const BATCH = 50;
  for (let i = 0; i < plan.inserts.length; i += BATCH) {
    const batch = plan.inserts.slice(i, i + BATCH).map((x) => x.payload);
    const { error } = await supabase.from('resource').insert(batch);
    if (error) throw new Error(`Resource batch insert (offset ${i}) failed: ${error.message}`);
    resourcesInserted += batch.length;
  }

  console.log('\n=== Apply Complete ===');
  console.log(`Categories updated: ${categoriesWritten}`);
  console.log(`Resources inserted: ${resourcesInserted}`);
  console.log(`Resources updated:  ${resourcesUpdated}`);
  console.log(`Total DB writes:    ${categoriesWritten + resourcesInserted + resourcesUpdated}`);
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  main().catch((err) => {
    console.error('Import failed:', err);
    process.exit(1);
  });
}
