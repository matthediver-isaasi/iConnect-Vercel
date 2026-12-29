/**
 * Neutralise GFI's "University Directory" menu wording in the stored navigation
 * template and on non-GFI tenants (destination database only). Repeatable.
 *
 * Usage:
 *   node scripts/fix-organisation-directory-menu-label.mjs           # dry run
 *   node scripts/fix-organisation-directory-menu-label.mjs --apply
 */
import { createClient } from '@supabase/supabase-js';
import { DESTINATION_PROJECT_REF } from './lib/destinationSupabaseTarget.mjs';
import {
  DIRECTORY_LINK_TARGETS,
  GFI_DIRECTORY_LABEL,
  NEUTRAL_DIRECTORY_LABEL,
  neutraliseMenuLabel,
} from '../api/_lib/navigationTemplateLabels.js';

const apply = process.argv.includes('--apply');
const { DEST_SUPABASE_URL: url, DEST_SUPABASE_KEY: key } = process.env;
if (!url || !key || new URL(url).hostname !== `${DESTINATION_PROJECT_REF}.supabase.co`) {
  throw new Error('DEST_SUPABASE_URL / DEST_SUPABASE_KEY must point at the destination project');
}
const supabase = createClient(url, key, { auth: { persistSession: false } });

async function run(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

const gfi = await run(supabase.from('tenant').select('id').eq('slug', 'gfi').single());

const pref = await run(supabase.from('platform_preferences')
  .select('value').eq('key', 'default_navigation_templates').maybeSingle());
let templateEntries = 0;
const menus = (pref?.value?.portal_menus || []).map((menu) => {
  const next = neutraliseMenuLabel(menu);
  if (next !== menu) templateEntries += 1;
  return next;
});

const candidates = () => supabase.from('portal_menu')
  .select('id, tenant_id, url, tenant:tenant_id(slug)')
  .neq('tenant_id', gfi.id)
  .eq('title', GFI_DIRECTORY_LABEL)
  .in('url', DIRECTORY_LINK_TARGETS)
  .order('id');

let rows = await run(candidates());

if (apply) {
  if (templateEntries) {
    await run(supabase.from('platform_preferences')
      .update({ value: { ...pref.value, portal_menus: menus }, updated_at: new Date().toISOString() })
      .eq('key', 'default_navigation_templates'));
  }
  if (rows.length) {
    // The filters are repeated so a label renamed since the read is left alone.
    const changed = await run(supabase.from('portal_menu')
      .update({ title: NEUTRAL_DIRECTORY_LABEL })
      .in('id', rows.map((row) => row.id))
      .neq('tenant_id', gfi.id)
      .eq('title', GFI_DIRECTORY_LABEL)
      .in('url', DIRECTORY_LINK_TARGETS)
      .select('id'));
    const ids = new Set(changed.map((row) => row.id));
    rows = rows.filter((row) => ids.has(row.id));
  }
}

const verb = apply ? 'changed' : 'to change';
console.log(`Template entries ${verb}: ${templateEntries}`);
console.log(`Tenant menu rows ${verb}: ${rows.length}`);
console.table(rows
  .map((row) => ({ slug: row.tenant?.slug, url: row.url, id: row.id }))
  .sort((a, b) => a.slug.localeCompare(b.slug) || a.url.localeCompare(b.url)));
if (!apply) console.log('Dry run only, nothing changed. Re-run with --apply.');
