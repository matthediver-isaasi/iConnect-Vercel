import { isSalesDomain, isSignupPath, SALES_ORIGIN } from './salesHosts.js';

/**
 * Keeps signup links and redirects on the environment they started from:
 * iconn.app, or dev.iconn.app and the other test copies. Only these fixed
 * domains can be returned, whatever host a request claims. isaasi.co.uk is live,
 * so what starts there belongs to iconn.app.
 */
const ENVIRONMENTS = ['dev', 'testing', 'preview', 'staging'];
const ROOT = 'iconn.app';

export function platformDomain(host, fallback = ROOT) {
  const name = String(host || '').split(',')[0].trim().toLowerCase().split(':')[0];
  if (isSalesDomain(name)) return ROOT;
  if (name !== ROOT && !name.endsWith(`.${ROOT}`)) return fallback;
  const environment = name.slice(0, -ROOT.length - 1).split('.').pop();
  return ENVIRONMENTS.includes(environment) ? `${environment}.${ROOT}` : ROOT;
}

export const requestPlatformDomain = (req, fallback) =>
  platformDomain(req?.headers?.['x-forwarded-host'] || req?.headers?.host, fallback);

/** The workspace preview, localhost and other copies that are not the live site. */
export function isTestHost(host) {
  const name = String(host || '').toLowerCase().split(':')[0];
  return name === 'localhost' || name.startsWith('[') || /^[\d.]+$/.test(name)
    || /\.(localhost|replit\.dev|replit\.app|repl\.co|vercel\.app)$/.test(name)
    || platformDomain(name) !== ROOT;
}

/**
 * Live signup is on isaasi.co.uk. Returns where a signup request must be sent
 * (tenant domains included), or null to serve it where it is.
 */
export function signupRedirect(host, path, search = '', hash = '') {
  if (!isSignupPath(path) || isSalesDomain(host) || isTestHost(host)) return null;
  return `${SALES_ORIGIN}/signup${search}${hash}`;
}
