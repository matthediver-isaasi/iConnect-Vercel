/**
 * Keeps signup links and redirects on the environment they started from:
 * iconn.app, or dev.iconn.app and the other test copies. Only these fixed
 * domains can be returned, whatever host a request claims.
 */
const ENVIRONMENTS = ['dev', 'testing', 'preview', 'staging'];
const ROOT = 'iconn.app';

export function platformDomain(host, fallback = ROOT) {
  const name = String(host || '').split(',')[0].trim().toLowerCase().split(':')[0];
  if (name !== ROOT && !name.endsWith(`.${ROOT}`)) return fallback;
  const environment = name.slice(0, -ROOT.length - 1).split('.').pop();
  return ENVIRONMENTS.includes(environment) ? `${environment}.${ROOT}` : ROOT;
}

export const requestPlatformDomain = (req, fallback) =>
  platformDomain(req?.headers?.['x-forwarded-host'] || req?.headers?.host, fallback);
