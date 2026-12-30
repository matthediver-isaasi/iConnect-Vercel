/* deploy-trigger: 2026-05-29 */
/**
 * GET /api/admin/onboarding-checklist
 *   ?view=guide           the guided workspace (null when the tenant has none)
 *   ?view=preview-members who "Preview member experience" can use
 *   ?view=progress        the step count for the portal's setup banner; null
 *                         for tenants that never ran the setup wizard
 * POST                    skip, unskip, minimise or dismiss in the guide, or
 *                         { action: 'not_needed', key, value } on a connection step
 *
 * Returns a small set of "first thing" milestones the dashboard checklist
 * card renders. Each item carries a status flag and (when relevant) a deep
 * link that takes the admin straight into the right configuration page.
 */

import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { getTenantAccess } from '../../_lib/packageAccess.js';
import { hasDetails } from '../../../shared/organisationDetails.js';
import { isOffered, offeredPriorities } from '../../../shared/onboardingOptions.js';
import { getSession } from '../../_lib/session.js';
import { OPTIONAL_STEPS, isNotNeeded, setupProgress } from '../../../shared/setupSteps.js';
import { sampleExclusion } from '../../_lib/sampleRegister.js';
import { GUIDE_MARKER, GuideError, loadGuide, previewOptions, updateGuide } from '../../_lib/gettingStarted.js';

async function handleGuide(req, res, ctx) {
  const adminKey = ctx.memberId ? `member:${ctx.memberId}` : `user:${ctx.tenantUserId}`;
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    // A member preview never shows or changes administrator guidance.
    if ((await getSession(req))?.data?.isMasquerading) {
      if (req.method === 'GET') return res.status(200).json({ guide: null });
      return res.status(403).json({ error: 'Return to admin first' });
    }
    if (req.method === 'POST') {
      return res.status(200).json({ guide: await updateGuide(supabase, ctx.tenantId, adminKey, req.body || {}) });
    }
    if (req.query?.view === 'preview-members') {
      return res.status(200).json(await previewOptions(supabase, ctx.tenantId, {
        search: req.query.search, callerMemberId: ctx.memberId,
      }));
    }
    return res.status(200).json({ guide: await loadGuide(supabase, ctx.tenantId, adminKey) });
  } catch (error) {
    if (error instanceof GuideError) return res.status(error.status).json({ error: error.message });
    console.error('[onboarding-checklist] guide error:', error.message);
    return res.status(503).json({ error: 'Getting started could not be loaded. Please try again.' });
  }
}

const CHOICES = 'setup_not_needed';

async function saveNotNeeded(req, res, tenantId) {
  const { key, value } = req.body || {};
  if (!OPTIONAL_STEPS.includes(key) || typeof value !== 'boolean') return res.status(400).json({ error: 'Invalid step' });
  if ((await getSession(req))?.data?.isMasquerading) return res.status(403).json({ error: 'Return to admin first' });
  const { data, error } = await supabase.from('tenant').select('settings').eq('id', tenantId).single();
  // Never write settings back from a failed read: that would erase them.
  if (error || !data) return res.status(503).json({ error: 'Could not save. Please try again.' });
  const settings = { ...data.settings, [CHOICES]: { ...data.settings?.[CHOICES], [key]: value } };
  const { error: saveError } = await supabase.from('tenant').update({ settings }).eq('id', tenantId);
  if (saveError) return res.status(503).json({ error: 'Could not save. Please try again.' });
  return res.status(200).json({ ok: true });
}

async function tableCount(tenantId, table, extraFilter) {
  const withoutSamples = await sampleExclusion(supabase, tenantId, table);
  let q = supabase.from(table).select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId);
  if (extraFilter) q = extraFilter(q);
  const { count } = await withoutSamples(q);
  return count || 0;
}

/**
 * The member created for the administrator at provisioning: the earliest owner
 * membership or, where that was never written, the earliest owner's email.
 */
async function provisionedAdminIds(tenantId) {
  const { data: memberships } = await supabase.from('tenant_membership').select('member_id')
    .eq('tenant_id', tenantId).eq('role', 'owner').not('member_id', 'is', null)
    .order('created_at').limit(1);
  if (memberships?.length) return [memberships[0].member_id];

  const { data: owners } = await supabase.from('tenant_user').select('email')
    .eq('tenant_id', tenantId).eq('role', 'owner').order('created_at').limit(1);
  if (!owners?.[0]?.email) return [];
  const { data: members } = await supabase.from('member').select('id')
    .eq('tenant_id', tenantId).eq('email', owners[0].email.toLowerCase());
  return (members || []).map((member) => member.id);
}

/** Members who are neither sample data nor the provisioned administrator. */
async function addedMemberCount(tenantId) {
  const adminIds = await provisionedAdminIds(tenantId);
  return tableCount(tenantId, 'member', (q) => adminIds.reduce(
    (query, id) => query.neq('id', id), q.eq('is_sample', false),
  ));
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });

  const ctx = await getTenantContext(req);
  if (!ctx?.tenantId) return res.status(401).json({ error: 'Authentication required' });
  if (!(await hasAdminAccess(ctx))) return res.status(403).json({ error: 'Admin access required' });

  const tenantId = ctx.tenantId;

  if (req.method === 'POST' && req.body?.action === 'not_needed') return saveNotNeeded(req, res, tenantId);

  const progressOnly = req.method === 'GET' && req.query?.view === 'progress';
  if (req.method === 'POST' || (req.query?.view && !progressOnly)) return handleGuide(req, res, ctx);

  // Established organisations must never be told their setup is unfinished.
  if (progressOnly) {
    const { data } = await supabase.from('tenant').select('onboarding_data').eq('id', tenantId).maybeSingle();
    if (!data?.onboarding_data?.[GUIDE_MARKER]) return res.status(200).json({ progress: null });
  }

  // The dashboard card steps aside for tenants that have the guide.
  if (await loadGuide(supabase, tenantId, 'card').catch(() => null)) {
    return res.status(200).json({ guided: true });
  }

  const [
    addedMembers, sampleMembers, realEvents, realResources, realPosts,
    integrationsRow, intentRows, brandingRow,
  ] = await Promise.all([
    addedMemberCount(tenantId),
    tableCount(tenantId, 'member', q => q.eq('is_sample', true)),
    tableCount(tenantId, 'event', q => q.eq('is_sample', false)),
    tableCount(tenantId, 'resource', q => q.eq('is_sample', false)),
    tableCount(tenantId, 'blog_post', q => q.eq('is_sample', false)),
    supabase.from('tenant_integrations').select('integration_type, is_enabled').eq('tenant_id', tenantId),
    supabase.from('tenant_integration_intent').select('integration_type, intent, configured_at').eq('tenant_id', tenantId),
    supabase.from('tenant').select('primary_color, logo_url, onboarding_data, settings').eq('id', tenantId).single(),
  ]);

  const enabled = new Set(
    (integrationsRow.data || []).filter(r => r.is_enabled).map(r => r.integration_type),
  );
  const intentByType = Object.fromEntries((intentRows.data || []).map(r => [r.integration_type, r]));

  const branding = brandingRow.data || {};
  const brandingDone = Boolean(branding.primary_color && branding.logo_url);

  // The wizard answers, for services the intent table does not record.
  const wizard = branding.onboarding_data?.integration_intent || {};
  const checklist = [
    {
      key: 'branding',
      label: 'Set your colours & logo',
      done: brandingDone,
      link: '/admin/branding',
    },
    {
      key: 'organisation_details',
      label: 'Add your organisation details',
      done: hasDetails(branding.settings?.business_details),
      link: '/admin/organisation-details',
    },
    {
      key: 'invite_real_member',
      label: 'Invite your first real member',
      done: addedMembers > 0,
      link: '/MemberRoleAssignment',
    },
    {
      key: 'first_event',
      label: 'Create your first event',
      done: realEvents > 0,
      link: '/CreateEvent',
    },
    {
      key: 'first_resource',
      label: 'Upload a resource',
      done: realResources > 0,
      link: '/ResourceManagement',
    },
    {
      key: 'first_post',
      label: 'Publish your first post',
      done: realPosts > 0,
      link: '/Articles',
    },
    {
      key: 'connect_payments',
      label: 'Connect Stripe for payments',
      done: enabled.has('stripe'),
      intent: intentByType.stripe?.intent || wizard.stripe || null,
      link: '/admin/integrations',
    },
    {
      key: 'connect_accounting',
      label: 'Connect accounting (Xero or QuickBooks)',
      done: enabled.has('xero') || enabled.has('quickbooks'),
      intent: intentByType.xero?.intent || intentByType.quickbooks?.intent || wizard.xero || wizard.quickbooks || null,
      link: '/admin/integrations',
    },
    {
      key: 'connect_zoom',
      label: 'Connect Zoom for online events',
      done: enabled.has('zoom'),
      intent: intentByType.zoom?.intent || wizard.zoom || null,
      link: '/admin/integrations',
    },
  ];

  // What they chose to try first goes on top.
  const access = await getTenantAccess(supabase, tenantId).catch(() => null);
  const chosen = offeredPriorities(branding.onboarding_data?.priorities, access);
  const priorities = await Promise.all(chosen.map(async (item) => ({
    key: `priority_${item.code}`,
    label: item.label,
    link: item.link,
    priority: true,
    tracked: Boolean(item.table),
    done: item.table ? await tableCount(tenantId, item.table, (q) => (item.match ? q.match(item.match) : q)) > 0 : false,
  })));
  // Direct Debit collects membership fees. The setup answer is read from
  // onboarding_data: tenant_integration_intent does not accept this type.
  if (isOffered(access, 'membership')) {
    checklist.splice(checklist.findIndex((item) => item.key === 'connect_payments'), 0, {
      key: 'connect_direct_debit',
      label: 'Set up Direct Debit with GoCardless',
      done: enabled.has('gocardless'),
      intent: branding.onboarding_data?.integration_intent?.gocardless || null,
      link: '/admin/integrations',
    });
  }
  // Do not list the same job twice.
  const covered = new Set(chosen.map((item) => ({ events: 'first_event', content: 'first_resource' })[item.code]));
  const items = [...priorities, ...checklist.filter((item) => !covered.has(item.key))];

  const sampleContentPresent = sampleMembers > 0
    || (await tableCount(tenantId, 'event', q => q.eq('is_sample', true))) > 0
    || (await tableCount(tenantId, 'resource', q => q.eq('is_sample', true))) > 0
    || (await tableCount(tenantId, 'blog_post', q => q.eq('is_sample', true))) > 0
    || (await tableCount(tenantId, 'organization', q => q.eq('is_sample', true))) > 0
    || (await tableCount(tenantId, 'sample_register', q => q.eq('kind', 'asset'))) > 0;

  const steps = items.map((item) => ({
    ...item,
    optional: OPTIONAL_STEPS.includes(item.key),
    notNeeded: isNotNeeded(item, branding.settings?.[CHOICES]),
  }));
  const progress = setupProgress(steps);
  if (progressOnly) return res.status(200).json({ progress });
  return res.status(200).json({
    checklist: steps,
    progress,
    sample_content_present: sampleContentPresent,
  });
}
