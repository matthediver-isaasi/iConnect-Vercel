/**
 * Remove GFI's dead public menu links from non-GFI tenants (destination database
 * only). Items are hidden or unlinked, never deleted. Repeatable.
 *
 * Usage:
 *   node scripts/fix-gfi-public-navigation.mjs                      # dry run
 *   node scripts/fix-gfi-public-navigation.mjs --apply              # writes a report
 *   node scripts/fix-gfi-public-navigation.mjs --restore=<report>   # dry run of the reversal
 *   node scripts/fix-gfi-public-navigation.mjs --restore=<report> --apply
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { DESTINATION_PROJECT_REF } from './lib/destinationSupabaseTarget.mjs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const restore = args.find((arg) => arg.startsWith('--restore='))?.slice('--restore='.length);
if (args.some((arg) => arg !== '--apply' && !arg.startsWith('--restore='))) {
  throw new Error(`Unknown argument in: ${args.join(' ')}`);
}

const { DEST_SUPABASE_URL: url, DEST_SUPABASE_KEY: key } = process.env;
if (!url || !key || new URL(url).hostname !== `${DESTINATION_PROJECT_REF}.supabase.co`) {
  throw new Error('DEST_SUPABASE_URL / DEST_SUPABASE_KEY must point at the destination project');
}
// Set the runtime target before loading application helpers.
process.env.SUPABASE_URL = url;
process.env.SUPABASE_SERVICE_KEY = key;
const { planTenantNavigationCleanup } = await import('../api/_lib/gfiPublicNavigationCleanup.js');
const { resolveUnknownPagePolicy } = await import('../api/_lib/unknownPagePolicy.js');
const supabase = createClient(url, key, { auth: { persistSession: false } });

async function run(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

async function allRows(build) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const page = await run(build().order('id').range(from, from + 999));
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

// Update one row only if it still holds the expected values.
async function update(change, expected, next) {
  let query = supabase.from('navigation_item').update(next)
    .eq('id', change.id).eq('tenant_id', change.tenantId).eq('title', change.title);
  for (const [column, value] of Object.entries(expected)) query = query.eq(column, value);
  return (await run(query.select('id'))).length === 1;
}

const print = (changes) => console.table(changes.map((c) => ({
  slug: c.slug, title: c.title, path: c.path, action: c.action, id: c.id, ...(c.result && { result: c.result }),
})));

if (restore) {
  const { changes } = JSON.parse(readFileSync(restore, 'utf8'));
  const applied = changes.filter((change) => change.result === 'applied').reverse();
  if (apply) {
    for (const change of applied) {
      change.result = await update(change, change.after, change.before) ? 'restored' : 'skipped: changed since';
    }
  }
  print(applied);
  console.log(apply ? 'Restore finished.' : 'Dry run only, nothing restored. Re-run with --apply.');
} else {
  const tenants = await allRows(() => supabase.from('tenant').select('id, slug, domain'));
  if (!tenants.some((tenant) => tenant.slug === 'gfi')) throw new Error('GFI tenant not found');

  const changes = [];
  for (const tenant of tenants.filter((t) => t.slug !== 'gfi').sort((a, b) => a.slug.localeCompare(b.slug))) {
    const items = await allRows(() => supabase.from('navigation_item').select('*').eq('tenant_id', tenant.id));
    const isMissing = async (path) => {
      // The policy also checks tenant status only for its homepage fallback.
      const outcome = await resolveUnknownPagePolicy(supabase, tenant, path).catch((error) => {
        if (error.message === 'Workspace settings could not be resolved') return { route_outcome: 'missing' };
        throw error;
      });
      // A saved redirect keeps the link useful; the send-to-homepage fallback does not.
      const redirected = outcome.found && !(outcome.target_url === '/' && outcome.status_code === 302);
      return outcome.route_outcome === 'missing' && !redirected;
    };
    const planned = await planTenantNavigationCleanup(items, isMissing);
    changes.push(...planned.map((change) => ({ tenantId: tenant.id, slug: tenant.slug, ...change })));
  }

  if (apply && changes.length) {
    mkdirSync('scripts/reports', { recursive: true });
    const report = `scripts/reports/gfi-public-navigation-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    // Saved before and after each write, so an interrupted run can still be reversed.
    const save = () => writeFileSync(report, `${JSON.stringify({ project: DESTINATION_PROJECT_REF, changes }, null, 2)}\n`);
    save();
    for (const change of changes) {
      change.result = 'applied';
      save();
      if (!await update(change, { ...change.before, is_active: true }, change.after)) {
        change.result = 'skipped: changed since it was read';
        save();
      }
    }
    console.log(`Reversal report: ${report}`);
  }
  print(changes);
  console.log(`${changes.length} item(s) ${apply ? 'processed' : 'to change'}.`);
  if (!apply) console.log('Dry run only, nothing changed. Re-run with --apply.');
}
