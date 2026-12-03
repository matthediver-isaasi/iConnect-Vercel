/**
 * Runtime configuration. The API base URL is read from the EXPO_PUBLIC_API_BASE_URL
 * environment variable (inlined at build time by Expo) and falls back to the default
 * below.
 *
 * Standalone releases use the existing production target, matching .env.example
 * and the retained legacy production profile. Local overrides are for development
 * only. Backend release readiness must be verified separately before submission.
 */
const raw = process.env.EXPO_PUBLIC_API_BASE_URL || 'https://iconn.app';

export const API_BASE_URL = raw.replace(/\/+$/, '');

/** How often (ms) the live attendance counter re-polls the dashboard. */
export const COUNTER_POLL_INTERVAL_MS = 10_000;

/**
 * Public, sign-in-free information pages for this app. These are fixed to the
 * production apex domain (not API_BASE_URL) so a development API override never
 * changes the privacy policy or support page shown to staff. Must match the App
 * Store Connect Privacy Policy URL and Support URL.
 */
export const PRIVACY_POLICY_URL = 'https://iconn.app/checkin-app/privacy';
export const SUPPORT_URL = 'https://iconn.app/checkin-app/support';
