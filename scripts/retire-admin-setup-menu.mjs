/**
 * Remove every menu link to the retired Admin Setup page: menu and navigation
 * rows for all workspaces, the entry in the stored default navigation template,
 * and the stored role permission. Repeatable. Nothing else is renumbered.
 *
 * Usage:
 *   node scripts/retire-admin-setup-menu.mjs                  # preview, destination database
 *   node scripts/retire-admin-setup-menu.mjs --apply
 *   node scripts/retire-admin-setup-menu.mjs --legacy [--apply]   # legacy development database
 */
import { createClient } from '@supabase/supabase-js';
import { DESTINATION_PROJECT_REF } from './lib/destinationSupabaseTarget.mjs';
import { isRetiredDestination, withoutRetiredDestinations } from '../shared/portalMenuLinks.js';

const apply = process.argv.includes('--apply');
const legacy = process.argv.includes('--legacy');
const prefix = legacy ? 'SOURCE' : 'DEST';
const url = process.env[`${prefix}_SUPABASE_URL`];
const key = process.env[`${prefix}_SUPABASE_KEY`];
if (!url || !key || (new URL(url).hostname === `${DESTINATION_PROJECT_REF}.supabase.co`) === legacy) {
  throw new Error(`${prefix}_SUPABASE_URL / ${prefix}_SUPABASE_KEY are missing or point at the wrong project`);
}
const supabase = createClient(url, key, { auth: { persistSession: false } });

const LINK_TABLES = ['portal_menu', 'portal_navigation_item', 'navigation_item'];
const PERMISSION_KEY = 'system.admin-setup';

async function run(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

async function matchingLinks(table) {
  const rows = await run(supabase.from(table).select('*').ilike('url', '%adminsetup%').order('id'));
  return rows.filter((row) => isRetiredDestination(row.url));
}

async function readTemplate() {
  const { data, error } = await supabase.from('platform_preferences')
    .select('value').eq('key', 'default_navigation_templates').maybeSingle();
  // The legacy database has no platform_preferences table.
  if (error && legacy && error.code === 'PGRST205') return null;
  if (error) throw new Error(error.message);
  return data?.value || null;
}

const templateMatches = (value) => [...(value?.portal_menus || []), ...(value?.portal_navigation_items || [])]
  .filter((entry) => isRetiredDestination(entry.url));

async function snapshot() {
  const links = {};
  for (const table of LINK_TABLES) links[table] = await matchingLinks(table);
  const template = await readTemplate();
  const permissions = await run(supabase.from('role_access_item').select('*').eq('item_key', PERMISSION_KEY));
  return { links, template, permissions };
}

const counts = ({ links, template, permissions }) => ({
  ...Object.fromEntries(LINK_TABLES.map((table) => [`${table} rows`, links[table].length])),
  'default template entries': templateMatches(template).length,
  'stored permission rows': permissions.length,
});

/** Anything hanging off a row or entry that is about to go. */
async function findChildren({ links, template, permissions }) {
  const children = [];
  const check = async (table, column, ids) => {
    if (!ids.length) return;
    const rows = await run(supabase.from(table).select(`id, ${column}`).in(column, ids));
    children.push(...rows.map((row) => `${table} ${row.id} (${column})`));
  };
  for (const table of LINK_TABLES) await check(table, 'parent_id', links[table].map((row) => row.id));
  await check('role_access_item', 'parent_id', permissions.map((row) => row.id));

  const keys = new Set(templateMatches(template).map((entry) => entry.template_key).filter(Boolean));
  for (const entry of [...(template?.portal_menus || []), ...(template?.portal_navigation_items || [])]) {
    if (keys.has(entry.parent_template_key) || keys.has(entry.menu_template_key)) {
      children.push(`template ${entry.template_key}`);
    }
  }
  return children;
}

const before = await snapshot();
console.log(`${legacy ? 'Legacy development' : 'Destination'} database, ${apply ? 'applying' : 'preview'}`);
console.log('Before:', counts(before));
// Full rows, so anything removed can be put back.
console.log('Matches:', JSON.stringify({
  ...before.links,
  template: templateMatches(before.template),
  permissions: before.permissions,
}, null, 2));

const children = await findChildren(before);
if (children.length) {
  throw new Error(`Nothing changed. These depend on an entry to be removed:\n${children.join('\n')}`);
}

if (!apply) {
  console.log('Preview only, nothing changed. Re-run with --apply.');
} else {
  if (templateMatches(before.template).length) {
    await run(supabase.from('platform_preferences')
      .update({
        value: {
          ...before.template,
          portal_menus: withoutRetiredDestinations(before.template.portal_menus),
          portal_navigation_items: withoutRetiredDestinations(before.template.portal_navigation_items),
        },
        updated_at: new Date().toISOString(),
      })
      .eq('key', 'default_navigation_templates'));
  }
  for (const table of LINK_TABLES) {
    const ids = before.links[table].map((row) => row.id);
    if (ids.length) await run(supabase.from(table).delete().in('id', ids));
  }
  if (before.permissions.length) {
    await run(supabase.from('role_access_item').delete().in('id', before.permissions.map((row) => row.id)));
  }
  console.log('After:', counts(await snapshot()));
}
