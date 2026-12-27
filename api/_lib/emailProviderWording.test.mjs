import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withoutProviderName } from '../../shared/emailProviderWording.js';

test('messages shown to tenants never name the email provider', () => {
  for (const [from, to] of [
    ['Mailgun did not enable HTTPS tracking.', 'The email service did not enable HTTPS tracking.'],
    ['Wait for Mailgun to issue the certificate.', 'Wait for the email service to issue the certificate.'],
    ['Enable HTTPS tracking for this Mailgun domain.', 'Enable HTTPS tracking for this domain.'],
    ['Mailgun webhook permission error (HTTP 403): no. Configure MAILGUN_EVENTS_API_KEY with webhook management permissions.',
      'The email service webhook permission error (HTTP 403): no. Please contact support.'],
    ['Wait for Mailgun domain verification.', 'Wait for domain verification.'],
    ['MAILGUN_API_KEY not configured', 'The email service setting not configured'],
  ]) assert.equal(withoutProviderName(from), to);
});

test('DNS values the tenant has to copy are untouched', () => {
  assert.equal(withoutProviderName('v=spf1 include:mailgun.org ~all'), 'v=spf1 include:mailgun.org ~all');
  assert.equal(withoutProviderName(undefined), undefined);
});
