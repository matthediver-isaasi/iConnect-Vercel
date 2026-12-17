import { getPublicBaseUrl } from './publicBaseUrl.js';

const APP_DOMAIN = process.env.APP_DOMAIN || 'iconn.app';

export function getTenantBaseUrl(tenantSlug, requestHost = null) {
  if (requestHost && !requestHost.includes('localhost') && !requestHost.includes('127.0.0.1')) {
    return `https://${requestHost}`;
  }
  if (!tenantSlug) {
    // Never fall back to the raw VERCEL_URL deployment domain for
    // user-facing links.
    return getPublicBaseUrl(null);
  }
  return `https://${tenantSlug}.${APP_DOMAIN}`;
}
