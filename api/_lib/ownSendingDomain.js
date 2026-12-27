/** The platform's sending domain, used by every workspace without its own (mail.iconn.app, mail.dev.iconn.app). */
const SHARED_DOMAIN = /^mail\.([a-z0-9-]+\.)?iconn\.app$/;

/**
 * The domain whose email activity a workspace may read, or null. The provider's
 * logs are per domain, so reading a shared one would show other organisations'
 * recipients and subjects.
 */
export function ownSendingDomain(tenant, sharedDomain) {
  const config = tenant?.settings?.email_domain;
  const domain = String(config?.domain || '').trim().toLowerCase();
  if (config?.status !== 'verified' || !domain) return null;
  return domain === sharedDomain || SHARED_DOMAIN.test(domain) ? null : domain;
}
