import assert from 'node:assert/strict';
import { test } from 'node:test';
import { platformDomain } from '../../shared/platformHost.js';

test('links stay on the environment they started from', () => {
  for (const host of ['dev.iconn.app', 'acme.dev.iconn.app', 'DEV.iconn.app:443']) assert.equal(platformDomain(host), 'dev.iconn.app', host);
  for (const host of ['iconn.app', 'www.iconn.app', 'acme.iconn.app']) assert.equal(platformDomain(host), 'iconn.app', host);
});

test('an unknown host can never become a link', () => {
  for (const host of ['evil.example', 'eviliconn.app', 'iconn.app.evil.example', '', undefined]) {
    assert.equal(platformDomain(host), 'iconn.app');
    assert.equal(platformDomain(host, null), null);
  }
});
