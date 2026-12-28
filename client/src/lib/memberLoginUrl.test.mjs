import test from 'node:test';
import assert from 'node:assert/strict';
import { memberLoginUrl } from './memberLoginUrl.js';

test('member login goes to the organisation named, and nowhere else', () => {
  assert.equal(memberLoginUrl(' Bnms '), 'https://bnms.iconn.app/login');
  assert.equal(memberLoginUrl('https://bnms.iconn.app/Dashboard?x=1'), 'https://bnms.iconn.app/login');
  assert.equal(memberLoginUrl('members.example.org.uk'), 'https://members.example.org.uk/login');
  for (const bad of ['', 'iconn.app', 'My Organisation', 'a@b.org', 'javascript:alert(1)', 'evil.com\\@x']) {
    assert.equal(memberLoginUrl(bad), null, bad);
  }
});
