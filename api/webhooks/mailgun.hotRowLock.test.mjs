import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('Mailgun webhook handler never writes per-event counter updates to email_campaign', () => {
  const source = fs.readFileSync(new URL('./mailgun.js', import.meta.url), 'utf8');
  assert.doesNotMatch(
    source,
    /increment_campaign_counter/,
    'Webhook must not call nonexistent increment_campaign_counter RPC on every event',
  );
  assert.doesNotMatch(
    source,
    /\.from\(['"]email_campaign['"]\)[\s\S]{0,120}\.update\(/,
    'Webhook must not synchronously UPDATE the single email_campaign row per event (causes Postgres ExclusiveLock / PostgREST 504 outages)',
  );
});
