/**
 * isaasi.co.uk serves iConnect's sales pages under its own address. It is not a
 * tenant domain. Signing in and signing up stay on iconn.app, where session
 * cookies work.
 */
export const SALES_DOMAIN = 'isaasi.co.uk';
export const SALES_ORIGIN = `https://${SALES_DOMAIN}`;

export const isSalesDomain = (host) => {
  const name = String(host || '').toLowerCase().split(':')[0];
  return name === SALES_DOMAIN || name === `www.${SALES_DOMAIN}`;
};

/** Screens that must be opened on iconn.app. */
export const isPlatformOnlyPath = (path) => /^\/(admin|platform|signup|signup-verify|register|login)(\/|$)/i.test(path);
