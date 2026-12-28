import { isSalesDomain } from "../../../shared/salesHosts.js";

// iConnect's own colours, for platform screens only (never a customer's portal).
// The logo pink is #EA008B; this is a shade deeper so white text stays readable.
export const ICONNECT_BRAND = { "--primary": "324 100% 41%", "--primary-foreground": "0 0% 100%", "--ring": "324 100% 41%" };
export const ICONNECT_LOGO = "/iconnect-logo.png";

/** Screens that belong to iConnect itself: its own website, signup and setup. */
export function isPlatformScreen(hostname, pathname) {
  return ["iconn.app", "www.iconn.app"].includes(hostname)
    || isSalesDomain(hostname)
    || /^\/(?:signup|signup-verify|register|admin\/onboarding)\/?$/i.test(pathname);
}
