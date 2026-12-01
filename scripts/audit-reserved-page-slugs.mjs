#!/usr/bin/env node
// Read-only audit: lists default-site (non-microsite) website pages whose slug
// is now a built-in app route (shared/memberAliases.js pageHasUrlConflict).
// Such pages are shadowed by the app route and can only be fixed by renaming
// the slug (Page Management shows a "URL conflict" badge on them).
//
// Run whenever RESERVED_MEMBER_SLUGS grows:
//   node scripts/audit-reserved-page-slugs.mjs            # DEST (production)
//   node scripts/audit-reserved-page-slugs.mjs --only=a,b # restrict to given slugs
//
// Uses DEST_SUPABASE_URL / DEST_SUPABASE_KEY. Performs SELECTs only.
import { createClient } from '@supabase/supabase-js';
import { pageHasUrlConflict } from '../shared/memberAliases.js';
import { readHomepageSlug } from '../api/_lib/homepage.js';

const url = process.env.DEST_SUPABASE_URL;
const key = process.env.DEST_SUPABASE_KEY;
if (!url || !key) {
  console.error('DEST_SUPABASE_URL and DEST_SUPABASE_KEY are required');
  process.exit(1);
}

const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg
  ? new Set(onlyArg.slice('--only='.length).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))
  : null;

const sb = createClient(url, key, { auth: { persistSession: false } });

const pages = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await sb
    .from('i_edit_page')
    .select('id, tenant_id, slug, title, status')
    .is('microsite_id', null)
    .order('id')
    .range(from, from + 999);
  if (error) throw new Error(`i_edit_page read failed: ${error.message}`);
  pages.push(...data);
  if (data.length < 1000) break;
}

const { data: tenants, error: tenantError } = await sb.from('tenant').select('id, name');
if (tenantError) throw new Error(`tenant read failed: ${tenantError.message}`);
const tenantName = Object.fromEntries(tenants.map((t) => [t.id, t.name]));

// A /home page that is the tenant's selected homepage is served at / (and
// /home redirects there), so it is not a conflict.
const homeSlugByTenant = {};
for (const t of tenants) homeSlugByTenant[t.id] = await readHomepageSlug(sb, t.id);

const conflicts = pages.filter((p) => {
  const slug = String(p.slug || '').trim().toLowerCase();
  if (only && !only.has(slug)) return false;
  return pageHasUrlConflict({ slug: String(p.slug || '').trim(), microsite_id: null }, homeSlugByTenant[p.tenant_id]);
});

console.log(`Scanned ${pages.length} default-site pages across ${tenants.length} tenants.`);
if (conflicts.length === 0) {
  console.log('No pages use a reserved app route slug.');
} else {
  console.log(`${conflicts.length} page(s) shadowed by a built-in app route:`);
  for (const p of conflicts) {
    console.log(`- ${tenantName[p.tenant_id] || p.tenant_id} | /${p.slug} | "${p.title}" | ${p.status} | ${p.id}`);
  }
}
