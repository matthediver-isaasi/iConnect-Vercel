/**
 * Tenants are not told which company delivers their email. Messages raised or
 * saved by the server can name it, so reword them where they are shown.
 * Lower-case hostnames (mailgun.org in DNS records) are left alone.
 */
export function withoutProviderName(text) {
  if (typeof text !== 'string') return text;
  return text
    // Configuration advice is for the platform owner, not the tenant.
    .replace(/\s*Configure MAILGUN_[A-Z_]+[^.]*\./g, ' Please contact support.')
    .replace(/MAILGUN_[A-Z_]+/g, 'The email service setting')
    .replace(/\bMailgun Events( API)?\b/g, 'delivery records')
    .replace(/\b([Tt]his|[Tt]he|[Aa]) Mailgun (domain|webhook|tracking)/g, '$1 $2')
    .replace(/\bMailgun (?=domain verification)/g, '')
    .replace(/(^|[.!?]\s+)Mailgun\b/g, '$1The email service')
    .replace(/\b(?:[Tt]he |[Aa] )?Mailgun\b/g, 'the email service');
}
