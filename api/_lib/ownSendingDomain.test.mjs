import test from 'node:test';
import assert from 'node:assert/strict';
import { ownSendingDomain } from './ownSendingDomain.js';

const tenant = (domain, status = 'verified') => ({ settings: { email_domain: { domain, status } } });

test('email logs are readable only for a verified domain of the workspace\'s own', () => {
  assert.equal(ownSendingDomain(tenant('Mail.Example.org'), 'mail.iconn.app'), 'mail.example.org');
  assert.equal(ownSendingDomain(tenant('selfserve4.iconn.app'), 'mail.iconn.app'), 'selfserve4.iconn.app');
});

test('the shared domain and missing or unverified domains expose nothing', () => {
  for (const value of [null, {}, tenant(''), tenant('example.org', 'pending'),
    tenant('mail.iconn.app'), tenant('mail.dev.iconn.app'), tenant('send.shared.test')]) {
    assert.equal(ownSendingDomain(value, 'send.shared.test'), null);
  }
});
