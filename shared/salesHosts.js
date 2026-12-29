/**
 * isaasi.co.uk serves iConnect's sales pages under its own address. It is not a
 * tenant domain. The signup form is served here; signing in and verifying a
 * signup stay on iconn.app, where session cookies work.
 */
export const SALES_DOMAIN = 'isaasi.co.uk';
export const SALES_ORIGIN = `https://${SALES_DOMAIN}`;

export const isSalesDomain = (host) => {
  const name = String(host || '').toLowerCase().split(':')[0];
  return name === SALES_DOMAIN || name === `www.${SALES_DOMAIN}`;
};

export const isSignupPath = (path) => /^\/(signup|register)\/?$/i.test(path);

/** Screens that must be opened on iconn.app. */
export const isPlatformOnlyPath = (path) => /^\/(admin|platform|signup-verify|login)(\/|$)/i.test(path);
