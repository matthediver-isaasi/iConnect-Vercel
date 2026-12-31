/**
 * Onboarding seeder — applies the wizard payload to a tenant.
 *
 * Called from POST /api/admin/onboarding/complete once the admin finishes the
 * blocking wizard. Idempotent: re-running with the same payload re-applies
 * branding / tier upserts but won't duplicate sample content (it skips when
 * is_sample rows already exist for the tenant).
 *
 * Inputs (all optional):
 *   - branding:           { primary_color, secondary_color, logo_url, tagline, description }
 *   - tiers:              [ { name, flat_cost, currency } ]
 *   - modules:            [ 'events', 'memberships', 'resources', 'articles', 'fundraising', 'forum' ]
 *   - integration_intent: { stripe, xero, quickbooks, zoom, ... -> 'connect_now'|'maybe_later'|'not_needed' }
 *   - custom_domain:      { intent: 'will_use'|'maybe_later'|'not_needed', domain?: string }
 *   - persona:            one of PERSONAS codes
 *   - sample_content:     false to start with an empty workspace
 *
 * Returns a summary describing what was seeded.
 */

import { sampleAddress } from './sampleGuard.js';
import { supabase } from './database.js';
import { getPersonaPack } from './personaSeedPacks.js';
import { snapshotSamples } from './sampleContent.js';
import { registerSamples } from './sampleRegister.js';
import { createProvisionJob, loadJob, publicJob, unavailableTypes, writeRows } from './libraryProvisioner.js';
import { addDemoConference, demoConferenceOwner } from './libraryDemoConference.js';
import { stableId, validTimezone } from './libraryPlan.js';
import { loadTenantPackage } from './packageAccess.js';
import { readRegister } from './sampleRegister.js';
export { removeSampleContent } from './sampleContent.js';

const VALID_INTEGRATION_TYPES = new Set([
  'stripe', 'xero', 'quickbooks', 'zoom', 'mailgun', 'wordpress', 'zoho',
]);
const VALID_INTENTS = new Set(['connect_now', 'maybe_later', 'not_needed']);

// A failed sample insert must not stop setup, but it must show in the logs.
const logFailure = (what, error) => { if (error) console.error(`[onboardingSeeder] sample ${what} insert error:`, error.message); };

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80) || `sample-${Date.now()}`;
}

async function applyBranding(tenantId, branding) {
  if (!branding || typeof branding !== 'object') return null;
  const allowed = ['primary_color', 'secondary_color', 'logo_url', 'tagline', 'description'];
  const patch = {};
  for (const k of allowed) {
    if (branding[k] !== undefined && branding[k] !== null) patch[k] = branding[k];
  }
  if (Object.keys(patch).length === 0) return null;
  const { error } = await supabase.from('tenant').update(patch).eq('id', tenantId);
  if (error) console.error('[onboardingSeeder] branding update error:', error.message);
  return patch;
}

async function applyTiers(tenantId, tiers) {
  if (!Array.isArray(tiers) || tiers.length === 0) return [];
  const created = [];
  for (const tier of tiers) {
    if (!tier?.name) continue;
    const { data, error } = await supabase
      .from('membership_tier_config')
      .insert({
        tenant_id: tenantId,
        name: tier.name,
        pricing_model: 'flat',
        flat_cost: Number.isFinite(Number(tier.flat_cost)) ? Number(tier.flat_cost) : 0,
        currency: tier.currency || 'GBP',
        structure_scope_type: 'organization',
      })
      .select('id, name')
      .single();
    if (error) {
      console.error('[onboardingSeeder] tier insert error:', error.message);
      continue;
    }
    created.push(data);
  }
  return created;
}

async function applyIntegrationIntents(tenantId, intents) {
  if (!intents || typeof intents !== 'object') return [];
  const written = [];
  for (const [type, intent] of Object.entries(intents)) {
    if (!VALID_INTEGRATION_TYPES.has(type) || !VALID_INTENTS.has(intent)) continue;
    const { error } = await supabase
      .from('tenant_integration_intent')
      .upsert(
        { tenant_id: tenantId, integration_type: type, intent, updated_at: new Date().toISOString() },
        { onConflict: 'tenant_id,integration_type' },
      );
    if (error) {
      console.error('[onboardingSeeder] intent upsert error:', error.message);
      continue;
    }
    written.push({ type, intent });
  }
  return written;
}

async function applyCustomDomainIntent(tenantId, customDomain) {
  if (!customDomain || typeof customDomain !== 'object') return null;
  // Store on tenant.onboarding_data via the caller; nothing further to do at
  // the row level — actual domain wiring happens in the existing Domains UI.
  return { intent: customDomain.intent, domain: customDomain.domain || null };
}

async function alreadySeededSample(tenantId) {
  const { count } = await supabase
    .from('event')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('is_sample', true);
  return (count || 0) > 0;
}

// The flags already mark these rows, so a register failure must not stop setup.
async function listInRegister(tenantId, summary, snapshot) {
  const records = [
    ['organization', [summary.organization]], ['member', summary.members], ['event', summary.events],
    ['resource', summary.resources], ['blog_post', summary.blog_posts],
  ].flatMap(([table, rows]) => rows.filter(Boolean).map((row) => ({ table, id: row.id, snapshot: snapshot?.[row.id] })));
  try {
    await registerSamples(supabase, tenantId, { records });
  } catch (error) {
    logFailure('register', error);
  }
}

/** The same conference, group and chats the library gives, for the built-in packs. */
async function seedDemoConference(tenantId, samples) {
  try {
    if (!(await readRegister(supabase, tenantId)).available || (await unavailableTypes(supabase)).length) return;
    const owner = await demoConferenceOwner(supabase, tenantId, await loadTenantPackage(supabase, tenantId));
    if (!owner) return;
    const { data: tenant } = await supabase.from('tenant').select('settings').eq('id', tenantId).single();
    const rows = [];
    const add = (table, row, { label, owner: part } = {}) => {
      rows.push({ table, row, label, ...(part ? { owner: part } : {}) });
      return row;
    };
    addDemoConference({
      rows, tenantId, add, id: (...parts) => stableId(tenantId, ...parts), now: new Date(),
      timezone: validTimezone(tenant?.settings?.timezone), owner, samples,
    });
    // Built in an order where each record follows what it refers to.
    for (let from = 0, to; from < rows.length; from = to) {
      for (to = from + 1; to < rows.length && rows[to].table === rows[from].table; to += 1);
      const refused = await writeRows(supabase, tenantId, rows[from].table, rows.slice(from, to), []);
      if (refused.length) console.error('[onboardingSeeder] sample conference records refused:', refused.length);
    }
  } catch (error) {
    logFailure('conference', error);
  }
}

async function seedSampleContent(tenantId, persona, defaultRoleId) {
  const started = await loadJob(supabase, tenantId);
  if (started) return { skipped: false, library: true, job: publicJob(started) };
  if (await alreadySeededSample(tenantId)) {
    return { skipped: true, reason: 'sample content already present' };
  }

  // The industry's approved library, copied in the background. The built-in
  // packs remain for installations and industries without one.
  const library = await createProvisionJob(supabase, tenantId, { industryCode: persona });
  if (library.available) return { skipped: false, library: true, job: library.job };

  const pack = getPersonaPack(persona);
  const summary = { organization: null, members: [], events: [], resources: [], blog_posts: [] };

  // Organization
  if (pack.organization?.name) {
    const { data: org, error: orgError } = await supabase
      .from('organization')
      .insert({
        name: pack.organization.name,
        tenant_id: tenantId,
        status: 'active',
        is_primary: false,
        is_sample: true,
        created_at: new Date().toISOString(),
      })
      .select('id, name')
      .single();
    logFailure('organisation', orgError);
    if (org) summary.organization = org;

    // Sample members linked to the sample org
    if (org && Array.isArray(pack.members)) {
      for (const m of pack.members) {
        const email = sampleAddress(m.email_suffix);
        const insert = {
          tenant_id: tenantId,
          organization_id: org.id,
          first_name: m.first_name,
          last_name: m.last_name,
          email,
          status: 'active',
          is_sample: true,
        };
        if (defaultRoleId) insert.role_id = defaultRoleId;
        const { data: member, error } = await supabase
          .from('member').insert(insert).select('*').single();
        logFailure('member', error);
        if (!error && member) summary.members.push(member);
      }
    }
  }

  // Events
  for (const ev of pack.events || []) {
    const { data: event, error: eventError } = await supabase
      .from('event')
      .insert({
        tenant_id: tenantId,
        title: ev.title,
        slug: slugify(ev.title),
        summary: ev.summary,
        start_date: ev.starts_at,
        status: 'published',
        is_sample: true,
      })
      .select('id, title')
      .single();
    logFailure('event', eventError);
    if (event) summary.events.push(event);
  }

  // Resources
  for (const r of pack.resources || []) {
    const { data: resource, error: resourceError } = await supabase
      .from('resource')
      .insert({
        tenant_id: tenantId,
        title: r.title,
        description: r.description,
        resource_type: 'external_link',
        target_url: 'https://example.com',
        is_sample: true,
      })
      .select('id, title')
      .single();
    logFailure('resource', resourceError);
    if (resource) summary.resources.push(resource);
  }

  // Blog posts
  for (const b of pack.blog_posts || []) {
    const { data: post, error: postError } = await supabase
      .from('blog_post')
      .insert({
        tenant_id: tenantId,
        title: b.title,
        slug: slugify(b.title),
        summary: b.summary,
        content: `<p>${b.summary}</p>`,
        published_date: new Date().toISOString(),
        status: 'published',
        is_sample: true,
      })
      .select('id, title')
      .single();
    logFailure('post', postError);
    if (post) summary.blog_posts.push(post);
  }

  const snapshot = await snapshotSamples(supabase, tenantId);
  await listInRegister(tenantId, summary, snapshot);
  await seedDemoConference(tenantId, summary.members);
  return { skipped: false, summary, snapshot };
}

async function findDefaultRoleId(tenantId) {
  const { data } = await supabase
    .from('role').select('id').eq('tenant_id', tenantId).eq('is_default', true).maybeSingle();
  return data?.id || null;
}

export async function runOnboardingSeeder(tenantId, payload = {}) {
  if (!tenantId || !supabase) return { success: false, error: 'workspace or db missing' };

  const branding = await applyBranding(tenantId, payload.branding);
  const tiers = await applyTiers(tenantId, payload.tiers);
  const intents = await applyIntegrationIntents(tenantId, payload.integration_intent);
  const customDomain = await applyCustomDomainIntent(tenantId, payload.custom_domain);

  const defaultRoleId = await findDefaultRoleId(tenantId);
  const sample = payload.sample_content === false
    ? { skipped: true, reason: 'not requested' }
    : await seedSampleContent(tenantId, payload.persona, defaultRoleId);

  return {
    success: true,
    branding,
    tiers_created: tiers,
    integration_intents: intents,
    custom_domain: customDomain,
    sample_content: sample,
  };
}
