import { supabase } from './database.js';
import { evaluateTenantOverride } from './tenantHostGuard.js';
import { isSalesDomain } from '../../shared/salesHosts.js';

const tenantCache = new Map();
const CACHE_TTL = 5 * 60 * 1000;
export const TENANT_FIELDS = 'id, name, slug, domain, status, logo_url, header_logo_url, favicon_url, primary_color, secondary_color, tagline, description, social_image_url, header_config, footer_config, footer_source, canvas_footer_id, branding_config, platform_branding, settings';
export const LEGACY_TENANT_FIELDS = 'id, name, slug, domain, status, logo_url, header_logo_url, favicon_url, primary_color, secondary_color, tagline, description, social_image_url, header_config, footer_config, branding_config, platform_branding, settings';

export function isMissingCanvasFooterColumn(error) {
  return error?.code === '42703'
    && /(?:footer_source|canvas_footer_id)/i.test(error.message || '');
}

export async function selectTenantWithFooterFallback(database, applyFilters) {
  let result = await applyFilters(database.from('tenant').select(TENANT_FIELDS));
  if (isMissingCanvasFooterColumn(result?.error)) {
    result = await applyFilters(database.from('tenant').select(LEGACY_TENANT_FIELDS));
  }
  return result;
}

export async function resolveTenantFromHost(hostname, { fresh = false } = {}) {
  console.log('[TenantResolver] resolveTenantFromHost called with:', hostname);
  
  if (!hostname) {
    console.log('[TenantResolver] No hostname provided');
    return null;
  }
  
  if (!supabase) {
    console.error('[TenantResolver] Supabase client not initialized');
    return null;
  }

  // isaasi.co.uk is the sales website: no workspace, whatever a domain field says.
  if (isSalesDomain(hostname)) return null;

  const cacheKey = hostname.toLowerCase();
  const disableCache = /^(1|true|yes|on)$/i.test(String(process.env.DISABLE_SHORT_TTL_CACHE || '').trim());
  const cached = disableCache ? null : tenantCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    console.log('[TenantResolver] Cache hit for:', cacheKey);
    // The cache authorizes host -> tenant identity, not mutable branding.
    // A writer in another serverless instance cannot invalidate this Map.
    if (fresh) {
      const { data, error } = await selectTenantWithFooterFallback(supabase, query => query
        .eq('id', cached.tenant.id)
        .eq('status', 'active')
        .maybeSingle());
      if (error || !data) throw new Error('Failed to load current workspace branding');
      return data;
    }
    return cached.tenant;
  }

  try {
    const host = hostname.toLowerCase().split(':')[0];
    console.log('[TenantResolver] Parsed host:', host);
    
    const isLocalhost = host === 'localhost' || host === '127.0.0.1';
    const isReplitDev = host.includes('.replit.dev') || host.includes('.repl.co');
    
    if (isLocalhost || isReplitDev) {
      console.log('[TenantResolver] Skipping localhost/replit dev');
      return null;
    }

    let slug = null;
    let customDomain = null;

    if (host.endsWith('.iconn.app')) {
      const parts = host.replace('.iconn.app', '').split('.');
      
      // Common non-tenant subdomains to skip
      // Includes environment indicators that could appear as first-level subdomains
      const nonTenantSubdomains = ['www', 'iconn', 'api', 'app', 'admin', 'staging', 'dev', 'testing', 'preview'];
      
      if (parts.length === 1) {
        // Standard format: {tenant}.iconn.app
        if (!nonTenantSubdomains.includes(parts[0].toLowerCase())) {
          slug = parts[0];
        }
      } else if (parts.length === 2) {
        // Preview/staging format: {tenant}.dev.iconn.app or {tenant}.testing.iconn.app
        // First part is tenant, second part is environment indicator (dev, testing, etc.)
        const environmentIndicators = ['dev', 'testing', 'preview', 'staging'];
        if (environmentIndicators.includes(parts[1].toLowerCase()) && 
            !nonTenantSubdomains.includes(parts[0].toLowerCase())) {
          slug = parts[0];
          console.log('[TenantResolver] Preview environment detected, environment:', parts[1]);
        }
      }
      console.log('[TenantResolver] Subdomain detected, slug:', slug);
    } else if (!host.includes('.iconn.app')) {
      // Normalize custom domain: strip www prefix if present
      customDomain = host.startsWith('www.') ? host.substring(4) : host;
      console.log('[TenantResolver] Custom domain detected:', customDomain, '(original:', host, ')');
    }

    if (!slug && !customDomain) {
      console.log('[TenantResolver] No slug or custom domain found');
      return null;
    }

    let tenant = null;

    if (slug) {
      console.log('[TenantResolver] Looking up by slug:', slug);
      const { data, error } = await selectTenantWithFooterFallback(supabase, (query) => query
        .eq('slug', slug)
        .eq('status', 'active')
        .maybeSingle());

      if (error) {
        if (fresh && error.code !== 'PGRST116') throw new Error('Failed to load current workspace branding');
        console.log('[TenantResolver] Slug lookup error:', error.message);
      }
      if (!error && data) {
        tenant = data;
        console.log('[TenantResolver] Found tenant by slug:', data.slug);
      }
    } else if (customDomain) {
      console.log('[TenantResolver] Looking up by domain:', customDomain);
      const { data, error } = await selectTenantWithFooterFallback(supabase, (query) => query
        .eq('domain', customDomain)
        .eq('status', 'active')
        .maybeSingle());

      if (error) {
        if (fresh && error.code !== 'PGRST116') throw new Error('Failed to load current workspace branding');
        console.log('[TenantResolver] Domain lookup error:', error.message, 'code:', error.code);
      }
      if (!error && data) {
        tenant = data;
        console.log('[TenantResolver] Found tenant by domain:', data.slug);
      } else {
        console.log('[TenantResolver] No tenant found for domain:', customDomain);
      }
    }

    // Only cache successful lookups to avoid caching failures
    if (tenant) {
      tenantCache.set(cacheKey, {
        tenant,
        expiresAt: Date.now() + CACHE_TTL
      });
    }

    return tenant;

  } catch (err) {
    if (fresh) throw err;
    console.error('[TenantResolver] Error resolving tenant:', err);
    return null;
  }
}

export function getHostFromRequest(req) {
  return req.headers['x-forwarded-host'] || req.headers.host || '';
}

export async function resolveTenantFromRequest(req, options = {}) {
  console.log('[TenantResolver] resolveTenantFromRequest called');
  
  if (!supabase) {
    console.error('[TenantResolver] Supabase client not initialized in resolveTenantFromRequest');
    return null;
  }
  
  // Nor may a ?tenant= or ?domain= override bring a workspace onto it.
  if (isSalesDomain(getHostFromRequest(req))) return null;

  // Support explicit tenant identifier from query or body for embedded contexts
  let tenantParam = req.query?.tenant || req.body?.tenant || req.query?.slug;
  let domainParam = req.query?.domain;
  
  console.log('[TenantResolver] Params - tenant:', tenantParam, 'domain:', domainParam);
  
  // Task #3390: on wildcard {slug}.iconn.app / {slug}.{env}.iconn.app hosts
  // the HOST slug is authoritative. Refuse a mismatched ?tenant=/?domain=
  // override and resolve from the host instead, so direct API calls can't
  // read another tenant's data from a typo'd subdomain. localhost,
  // *.replit.dev, and custom domains keep the param behaviour (embeds).
  if (tenantParam || domainParam) {
    const requestHost = getHostFromRequest(req);
    const { hostSlug, allowOverride } = evaluateTenantOverride(requestHost, tenantParam);
    if (hostSlug && !allowOverride) {
      console.warn('[TenantResolver] Refusing tenant/domain override on wildcard host', requestHost,
        '- host slug', hostSlug, 'wins over params tenant:', tenantParam, 'domain:', domainParam);
      tenantParam = null;
      domainParam = null;
    }
  }
  
  if (tenantParam) {
    console.log('[TenantResolver] Trying tenant param lookup:', tenantParam);
    // Try lookup by slug first
    const { data: bySlug, error: slugError } = await selectTenantWithFooterFallback(supabase, (query) => query
      .eq('slug', tenantParam)
      .eq('status', 'active')
      .maybeSingle());
    
    if (bySlug) {
      console.log('[TenantResolver] Found by slug param:', bySlug.slug);
      return bySlug;
    }
    if (slugError) {
      if (options.fresh && slugError.code !== 'PGRST116') throw new Error('Failed to load current workspace branding');
      console.log('[TenantResolver] Slug param lookup error:', slugError.message);
    }
    
    // Fallback: try lookup by domain/subdomain
    const { data: byDomain, error: domainError } = await selectTenantWithFooterFallback(supabase, (query) => query
      .eq('domain', tenantParam)
      .eq('status', 'active')
      .maybeSingle());
    
    if (byDomain) {
      console.log('[TenantResolver] Found by domain param:', byDomain.slug);
      return byDomain;
    }
    if (domainError) {
      if (options.fresh && domainError.code !== 'PGRST116') throw new Error('Failed to load current workspace branding');
      console.log('[TenantResolver] Domain param lookup error:', domainError.message);
    }
  }
  
  // Support explicit domain parameter
  if (domainParam) {
    console.log('[TenantResolver] Trying domain param lookup:', domainParam);
    const { data: byDomain, error } = await selectTenantWithFooterFallback(supabase, (query) => query
      .eq('domain', domainParam)
      .eq('status', 'active')
      .maybeSingle());
    
    if (byDomain) {
      console.log('[TenantResolver] Found by domain param:', byDomain.slug);
      return byDomain;
    }
    if (error) {
      if (options.fresh && error.code !== 'PGRST116') throw new Error('Failed to load current workspace branding');
      console.log('[TenantResolver] Domain param lookup error:', error.message);
    }
  }
  
  // Fall back to host-based resolution
  const hostname = getHostFromRequest(req);
  console.log('[TenantResolver] Falling back to host-based resolution, hostname:', hostname);
  return resolveTenantFromHost(hostname, options);
}

export function clearTenantCache(slugOrDomain) {
  if (slugOrDomain) {
    for (const [key] of tenantCache) {
      if (key.includes(slugOrDomain)) {
        tenantCache.delete(key);
      }
    }
  } else {
    tenantCache.clear();
  }
}
