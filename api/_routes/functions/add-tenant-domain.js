import { supabase } from '../../_lib/database.js';
import { getTenantContext } from '../../_lib/tenantContext.js';
import { getSessionTenantUser } from '../../_lib/session.js';
import { isSalesDomain } from '../../../shared/salesHosts.js';
import { webHosts } from '../../_lib/domainDnsStatus.js';
import { registerDomainSafely, friendlyVercelError, isPlatformOwnedDomain, detachDomainFromProject } from '../../_lib/vercelDomains.js';

const VERCEL_TOKEN = process.env.VERCEL_API_TOKEN;
const VERCEL_PROJECT_ID = process.env.VERCEL_PROJECT_ID;
const VERCEL_TEAM_ID = process.env.VERCEL_TEAM_ID;
const PLATFORM_DOMAIN = process.env.APP_DOMAIN || 'iconn.app';

async function isAdministrator(ctx, req, dependencies = {}) {
  const database = dependencies.supabase || supabase;
  const sessionTenantUser = dependencies.getSessionTenantUser || getSessionTenantUser;
  if (ctx.isSuperAdmin) return true;
  
  // For tenant_user sessions, check their role
  if (ctx.tenantUserId) {
    const tenantUser = await sessionTenantUser(req);
    if (tenantUser) {
      // Allow owner, admin, or no role set (legacy accounts)
      return tenantUser.role === 'owner' || tenantUser.role === 'admin' || !tenantUser.role;
    }
  }
  
  // For member sessions, check role permissions
  if (!ctx.roleId) return false;
  
  const { data: role } = await database
    .from('role')
    .select('name, excluded_features')
    .eq('id', ctx.roleId)
    .single();
  
  if (!role) return false;
  
  if (role.name === 'Administrator') return true;
  
  const excludedFeatures = role.excluded_features || [];
  return !excludedFeatures.some(f => f === 'admin.*' || f === 'admin.settings' || f === 'admin.settings.domains');
}

export function createAddTenantDomainHandler(dependencies = {}) {
  const database = dependencies.supabase || supabase;
  const resolveTenantContext = dependencies.getTenantContext || getTenantContext;
  const registerDomain = dependencies.registerDomainSafely || registerDomainSafely;
  const vercelToken = dependencies.vercelToken ?? VERCEL_TOKEN;
  const vercelProjectId = dependencies.vercelProjectId ?? VERCEL_PROJECT_ID;
  const vercelTeamId = dependencies.vercelTeamId ?? VERCEL_TEAM_ID;
  const platformDomain = dependencies.platformDomain || PLATFORM_DOMAIN;
  const detachDomain = dependencies.detachDomainFromProject || detachDomainFromProject;

  return async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { domain } = req.body;

  if (!domain) {
    return res.status(400).json({ error: 'Domain is required' });
  }

  const cleanDomain = domain.toLowerCase().trim().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/$/, '');

  if (!cleanDomain.includes('.') || cleanDomain.includes(' ')) {
    return res.status(400).json({ error: 'Invalid domain format' });
  }

  if (isSalesDomain(cleanDomain)) {
    return res.status(400).json({ error: 'This domain belongs to the platform and cannot be added.' });
  }

  if (isPlatformOwnedDomain(cleanDomain, platformDomain)) {
    return res.status(400).json({
      error: `Domains under ${platformDomain} are managed by the platform and cannot be added as custom domains.`,
    });
  }

  try {
    const ctx = await resolveTenantContext(req);
    if (!ctx.isAuthenticated) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const isAdmin = await isAdministrator(ctx, req, {
      supabase: database,
      getSessionTenantUser: dependencies.getSessionTenantUser,
    });
    if (!isAdmin) {
      return res.status(403).json({ error: 'Administrator access required to manage domains' });
    }

    const tenantId = ctx.tenantId;
    if (!tenantId) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const { data: existingTenant, error: existingTenantError } = await database
      .from('tenant')
      .select('id')
      .eq('domain', cleanDomain)
      .neq('id', tenantId)
      .maybeSingle();

    if (existingTenantError) {
      console.error('[Add Domain] Error checking existing tenant domain:', existingTenantError);
      return res.status(500).json({ error: 'Failed to check domain availability' });
    }

    if (existingTenant) {
      return res.status(400).json({ error: 'This domain is already in use by another workspace' });
    }

    if ((vercelToken && !vercelProjectId) || (!vercelToken && vercelProjectId)) {
      console.error('[Add Domain] Vercel API configuration is incomplete');
      return res.status(500).json({ error: 'Domain registration is not configured correctly' });
    }

    if (vercelToken && vercelProjectId) {
      const config = {
        token: vercelToken,
        projectId: vercelProjectId,
        teamId: vercelTeamId,
        platformDomain,
      };
      const attached = [];
      for (const host of webHosts(cleanDomain)) {
        const registration = await registerDomain(config, host);
        if (!registration.ok) {
          console.error('[Add Domain] Safe Vercel registration failed:', host, registration.reason, registration.error || registration.response?.json);
          // Undo only what this request attached, so nothing is left half added.
          for (const done of attached) await detachDomain(config, done);
          return res.status(400).json({
            error: `${host}: ${friendlyVercelError(registration.response?.json?.error, registration.reason)}`,
          });
        }
        if (registration.status === 'attached') attached.push(host);
      }
    } else {
      console.log('[Add Domain] Vercel API not configured, skipping domain registration');
    }

    const { error: updateError } = await database
      .from('tenant')
      .update({ domain: cleanDomain })
      .eq('id', tenantId);

    if (updateError) {
      console.error('[Add Domain] Error updating tenant:', updateError);
      return res.status(500).json({ error: 'Failed to save domain' });
    }

    return res.status(200).json({
      success: true,
      domain: cleanDomain,
      vercelConfigured: !!(vercelToken && vercelProjectId),
      dnsInstructions: {
        aRecord: {
          type: 'A',
          name: '@',
          value: '76.76.21.21'
        },
        cname: {
          type: 'CNAME',
          name: 'www',
          value: 'cname.vercel-dns.com'
        }
      }
    });

  } catch (err) {
    console.error('[Add Domain] Error:', err);
    return res.status(500).json({ error: 'Failed to add domain' });
  }
  };
}

export default createAddTenantDomainHandler();
